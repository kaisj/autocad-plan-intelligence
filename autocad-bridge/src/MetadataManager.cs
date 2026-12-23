using System;
using System.Text.Json;
using Autodesk.AutoCAD.DatabaseServices;

namespace Kjl.AutoCadBridge
{
    public static class MetadataManager
    {
        private const string DictKey = "KJL_PLAN_INTELLIGENCE";
        private const string XRecordName = "ZONE_METADATA_V1";

        public static (string Uuid, ZoneMetadataDto? Metadata, string Source) ReadOrCreateZoneMetadata(
            Transaction tr,
            Entity ent,
            bool createIfMissing)
        {
            if (!ent.ExtensionDictionary.IsNull)
            {
                var dict = (DBDictionary)tr.GetObject(ent.ExtensionDictionary, OpenMode.ForRead);
                if (dict.Contains(DictKey))
                {
                    var subDict = (DBDictionary)tr.GetObject(dict.GetAt(DictKey), OpenMode.ForRead);
                    if (subDict.Contains(XRecordName))
                    {
                        var xrec = (Xrecord)tr.GetObject(subDict.GetAt(XRecordName), OpenMode.ForRead);
                        var values = xrec.Data?.AsArray();
                        if (values != null && values.Length > 0 && values[0].Value is string json)
                        {
                            var meta = JsonSerializer.Deserialize<ZoneMetadataDto>(json, new JsonSerializerOptions
                            {
                                PropertyNameCaseInsensitive = true
                            });
                            if (meta != null && !string.IsNullOrWhiteSpace(meta.Uuid))
                            {
                                return (meta.Uuid, meta, "EXTENSION_DICTIONARY_UUID");
                            }
                        }
                    }
                }
            }

            string generatedUuid = Guid.NewGuid().ToString();
            if (createIfMissing)
            {
                var defaultMeta = new ZoneMetadataDto
                {
                    Uuid = generatedUuid,
                    Code = $"Z-{ent.Handle}",
                    Name = $"{ent.Layer} ({ent.Handle})",
                    Category = ent.Layer.StartsWith("DASH_") ? ent.Layer.Substring(5) : ent.Layer,
                    Lot = ent.Layer,
                    Status = "NOT_STARTED",
                    Progress = 0
                };
                WriteZoneMetadata(tr, ent, defaultMeta);
                return (generatedUuid, defaultMeta, "EXTENSION_DICTIONARY_UUID");
            }

            return (generatedUuid, null, "AUTOCAD_HANDLE");
        }

        public static void WriteZoneMetadata(Transaction tr, Entity ent, ZoneMetadataDto metadata)
        {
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

            string json = JsonSerializer.Serialize(metadata, new JsonSerializerOptions
            {
                PropertyNamingPolicy = JsonNamingPolicy.CamelCase
            });

            var xrec = new Xrecord
            {
                Data = new ResultBuffer(new TypedValue((int)DxfCode.Text, json))
            };

            if (kjlDict.Contains(XRecordName))
            {
                var existing = (Xrecord)tr.GetObject(kjlDict.GetAt(XRecordName), OpenMode.ForWrite);
                existing.Data = xrec.Data;
            }
            else
            {
                kjlDict.SetAt(XRecordName, xrec);
                tr.AddNewlyCreatedDBObject(xrec, true);
            }
        }
    }
}
