using System;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Autodesk.AutoCAD.DatabaseServices;

namespace Kjl.AutoCadBridge
{
    public static class MetadataManager
    {
        private const string DictKey = "KJL_PLAN_INTELLIGENCE";
        private const string XRecordName = "ZONE_METADATA_V1";
        private const int XRecordChunkSize = 200;

        private static readonly JsonSerializerOptions ReadOpts = new()
        {
            PropertyNameCaseInsensitive = true
        };

        private static readonly JsonSerializerOptions WriteOpts = new()
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase
        };

        /// <summary>
        /// Derives a stable, deterministic UUID from the drawing FingerprintGuid and entity Handle
        /// so zone identity stays consistent across re-extractions even in READ_ONLY mode.
        /// </summary>
        public static string ComputeDeterministicUuid(Database? db, Entity ent)
        {
            string docFp = "NO_DB";
            try
            {
                if (db != null && !string.IsNullOrWhiteSpace(db.FingerprintGuid))
                    docFp = db.FingerprintGuid;
            }
            catch
            {
                // fallback if FingerprintGuid is unavailable on transient DB
            }

            string seed = $"{docFp}:{ent.Handle}";
            using var sha = SHA256.Create();
            byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(seed));
            var guidBytes = new byte[16];
            Array.Copy(hash, 0, guidBytes, 0, 16);
            // Set RFC-4122 version 5 / variant bits for canonical formatting
            guidBytes[6] = (byte)((guidBytes[6] & 0x0F) | 0x50);
            guidBytes[8] = (byte)((guidBytes[8] & 0x3F) | 0x80);
            return new Guid(guidBytes).ToString();
        }

        public static string ComputeFingerprint(string handle, double nativeArea, double nativePerimeter, ZoneMetadataDto? meta)
        {
            string canonical = string.Join("|",
                handle,
                Math.Round(nativeArea, 4).ToString(CultureInfo.InvariantCulture),
                Math.Round(nativePerimeter, 4).ToString(CultureInfo.InvariantCulture),
                meta?.Code ?? "",
                meta?.Name ?? "",
                meta?.Lot ?? "",
                meta?.Status ?? "",
                Math.Round(meta?.Progress ?? 0, 2).ToString(CultureInfo.InvariantCulture),
                meta?.Contractor ?? "",
                meta?.Observations ?? "");

            using var sha = SHA256.Create();
            byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(canonical));
            return BitConverter.ToString(hash, 0, 8).Replace("-", "").ToLowerInvariant();
        }

        public static (string Uuid, ZoneMetadataDto? Metadata, string Source) ReadOrCreateZoneMetadata(
            Transaction tr,
            Entity ent,
            bool createIfMissing)
        {
            try
            {
                if (!ent.IsErased && !ent.ExtensionDictionary.IsNull)
                {
                    var dict = tr.GetObject(ent.ExtensionDictionary, OpenMode.ForRead) as DBDictionary;
                    if (dict != null && dict.Contains(DictKey))
                    {
                        var subDict = tr.GetObject(dict.GetAt(DictKey), OpenMode.ForRead) as DBDictionary;
                        if (subDict != null && subDict.Contains(XRecordName))
                        {
                            var xrec = tr.GetObject(subDict.GetAt(XRecordName), OpenMode.ForRead) as Xrecord;
                            var values = xrec?.Data?.AsArray();
                            if (values != null && values.Length > 0)
                            {
                                var sb = new StringBuilder();
                                for (int i = 0; i < values.Length; i++)
                                {
                                    if (values[i].Value is string chunk)
                                        sb.Append(chunk);
                                }
                                string json = sb.ToString();
                                if (!string.IsNullOrWhiteSpace(json))
                                {
                                    var meta = JsonSerializer.Deserialize<ZoneMetadataDto>(json, ReadOpts);
                                    if (meta != null && !string.IsNullOrWhiteSpace(meta.Uuid))
                                    {
                                        meta.Revision = Math.Max(1, meta.Revision);
                                        return (meta.Uuid, meta, "EXTENSION_DICTIONARY_UUID");
                                    }
                                }
                            }
                        }
                    }
                }
            }
            catch
            {
                // Fall back to deterministic handle-based identity if XRecord is malformed or unreadable
            }

            string stableUuid = ComputeDeterministicUuid(ent.Database, ent);
            if (createIfMissing && !ent.IsErased)
            {
                var defaultMeta = new ZoneMetadataDto
                {
                    Uuid = stableUuid,
                    Code = $"Z-{ent.Handle}",
                    Name = $"{ent.Layer} ({ent.Handle})",
                    Category = ent.Layer.StartsWith("DASH_", StringComparison.OrdinalIgnoreCase) ? ent.Layer.Substring(5) : ent.Layer,
                    Lot = ent.Layer,
                    Status = "NOT_STARTED",
                    Progress = 0,
                    Revision = 1
                };
                defaultMeta.Fingerprint = ComputeFingerprint(ent.Handle.ToString(), 0, 0, defaultMeta);
                WriteZoneMetadata(tr, ent, defaultMeta);
                return (stableUuid, defaultMeta, "EXTENSION_DICTIONARY_UUID");
            }

            return (stableUuid, null, "AUTOCAD_HANDLE");
        }

        private static ResultBuffer BuildChunkedResultBuffer(string json)
        {
            var rb = new ResultBuffer();
            if (string.IsNullOrEmpty(json))
            {
                rb.Add(new TypedValue((int)DxfCode.Text, ""));
                return rb;
            }
            for (int offset = 0; offset < json.Length; offset += XRecordChunkSize)
            {
                int len = Math.Min(XRecordChunkSize, json.Length - offset);
                rb.Add(new TypedValue((int)DxfCode.Text, json.Substring(offset, len)));
            }
            return rb;
        }

        public static void WriteZoneMetadata(Transaction tr, Entity ent, ZoneMetadataDto metadata)
        {
            if (ent.IsErased)
                throw new InvalidOperationException("Cannot write metadata to an erased entity.");

            metadata.Revision = Math.Max(1, metadata.Revision);

            if (!ent.IsWriteEnabled)
                ent.UpgradeOpen();

            if (ent.ExtensionDictionary.IsNull)
            {
                ent.CreateExtensionDictionary();
            }

            var extDict = (DBDictionary)tr.GetObject(ent.ExtensionDictionary, OpenMode.ForWrite);
            DBDictionary kjlDict;
            if (extDict.Contains(DictKey))
            {
                kjlDict = (DBDictionary)tr.GetObject(extDict.GetAt(DictKey), OpenMode.ForWrite);
            }
            else
            {
                kjlDict = new DBDictionary();
                extDict.SetAt(DictKey, kjlDict);
                tr.AddNewlyCreatedDBObject(kjlDict, true);
            }

            string json = JsonSerializer.Serialize(metadata, WriteOpts);
            using var buffer = BuildChunkedResultBuffer(json);

            if (kjlDict.Contains(XRecordName))
            {
                var existing = (Xrecord)tr.GetObject(kjlDict.GetAt(XRecordName), OpenMode.ForWrite);
                existing.Data = buffer;
            }
            else
            {
                var xrec = new Xrecord { Data = buffer };
                kjlDict.SetAt(XRecordName, xrec);
                tr.AddNewlyCreatedDBObject(xrec, true);
            }
        }
    }
}
