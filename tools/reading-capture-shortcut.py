#!/usr/bin/env python3
"""Generate the "Reading capture" Shortcut as a signed .shortcut file and open it for import.

    python3 tools/reading-capture-shortcut.py --app http://<app on the mesh>:4321 [--name ...] [--out dir]

Asks the app (over the mesh) for its capture key and public capture URL, then builds a
share-sheet shortcut that POSTs {"url", "device", "key"} to <public url>/api/capture and shows
the app's answer ("Saved …" / "Not saved: …") as a notification. The public URL works without
NetBird; with no public URL the app's mesh address is used. Neither the address nor the key is
in this file (the repo is public), and the .shortcut file holds the key: don't share it.
--url/--key override what the app says (for testing against a local server).

Every action input is a WFTextTokenString template on purpose: bare attachments and implicit
previous-output chaining are silently ignored by Shortcuts when importing generated files
(macOS/iOS 26). The body type is spelled "Json"; "JSON" sends no body.

Before 2026-12 this Shortcut appended to capture-<device>.txt in iCloud Drive; that wrote a
file on every share and asked for permission each time. The processor still reads those files.
"""
import argparse
import json
import urllib.request
import os
import plistlib
import subprocess
import uuid

ap = argparse.ArgumentParser()
ap.add_argument("--app", default=os.environ.get("READING_CAPTURE_URL", ""), help="the app on the mesh")
ap.add_argument("--url", default="", help="capture base URL (default: the app's public URL)")
ap.add_argument("--key", default="", help="capture key (default: asked from the app)")
ap.add_argument("--name", default="Reading capture")
ap.add_argument("--out", default=os.path.expanduser("~/Downloads"))
ap.add_argument("--debug", action="store_true", help="end with an output of what was sent and the answer, for `shortcuts run --output-path`")
args = ap.parse_args()
base, key = args.url, args.key
if not (base and key):
    if not args.app.startswith("http"):
        ap.error("give the app's mesh address with --app (or READING_CAPTURE_URL), or both --url and --key")
    with urllib.request.urlopen(args.app.rstrip("/") + "/api/capture-key", timeout=10) as r:
        info = json.load(r)
    base = base or info.get("publicUrl") or args.app
    key = key or info["key"]
endpoint = base.rstrip("/") + "/api/capture"
print(f"shortcut posts to {endpoint}")

U = lambda: str(uuid.uuid4()).upper()
u_dev, u_urls, u_resp, u_msg = U(), U(), U(), U()


def out(u, name):
    return {"OutputUUID": u, "Type": "ActionOutput", "OutputName": name}


def tok(parts):
    """Text template: strings stay literal, dicts become variable attachments."""
    s, att = "", {}
    for p in parts:
        if isinstance(p, str):
            s += p
        else:
            att[f"{{{len(s)}, 1}}"] = p
            s += "￼"
    return {"Value": {"string": s, "attachmentsByRange": att}, "WFSerializationType": "WFTextTokenString"}


def field(key, value_parts):
    return {"WFItemType": 0, "WFKey": tok([key]), "WFValue": tok(value_parts)}


actions = [
    {"WFWorkflowActionIdentifier": "is.workflow.actions.detect.link",
     "WFWorkflowActionParameters": {"UUID": u_urls, "WFInput": tok([{"Type": "ExtensionInput"}])}},
    {"WFWorkflowActionIdentifier": "is.workflow.actions.getdevicedetails",
     "WFWorkflowActionParameters": {"UUID": u_dev, "WFDeviceDetail": "Device Name"}},
    {"WFWorkflowActionIdentifier": "is.workflow.actions.downloadurl",
     "WFWorkflowActionParameters": {
         "UUID": u_resp,
         "WFURL": tok([endpoint]),
         "WFHTTPMethod": "POST",
         "WFHTTPBodyType": "Json",
         "WFJSONValues": {"Value": {"WFDictionaryFieldValueItems": [
             field("url", [out(u_urls, "URLs")]),
             field("device", [out(u_dev, "Device Name")]),
             field("key", [key]),
         ]}, "WFSerializationType": "WFDictionaryFieldValue"},
         "ShowHeaders": False,
     }},
    {"WFWorkflowActionIdentifier": "is.workflow.actions.getvalueforkey",
     "WFWorkflowActionParameters": {"UUID": u_msg, "WFGetDictionaryValueType": "Value",
                                    "WFDictionaryKey": tok(["message"]),
                                    "WFInput": tok([out(u_resp, "Contents of URL")])}},
    {"WFWorkflowActionIdentifier": "is.workflow.actions.notification",
     "WFWorkflowActionParameters": {"WFNotificationActionBody": tok([out(u_msg, "Dictionary Value")]),
                                    "WFNotificationActionSound": False}},
]
if args.debug:
    actions.append({"WFWorkflowActionIdentifier": "is.workflow.actions.output",
                    "WFWorkflowActionParameters": {"WFOutput": tok(["urls=", out(u_urls, "URLs"), " device=", out(u_dev, "Device Name"),
                                                                    " answer=", out(u_resp, "Contents of URL")])}})
workflow = {
    "WFWorkflowMinimumClientVersion": 900, "WFWorkflowMinimumClientVersionString": "900",
    "WFWorkflowClientVersion": "2607.0.3",
    "WFWorkflowIcon": {"WFWorkflowIconStartColor": 4282601983, "WFWorkflowIconGlyphNumber": 59511},
    "WFWorkflowTypes": ["ActionExtension"],
    "WFWorkflowInputContentItemClasses": ["WFURLContentItem", "WFSafariWebPageContentItem", "WFStringContentItem",
                                          "WFRichTextContentItem", "WFPDFContentItem"],
    "WFWorkflowNoInputBehavior": {"Name": "WFWorkflowNoInputBehaviorGetClipboard", "Parameters": {}},
    "WFWorkflowHasShortcutInputVariables": True, "WFWorkflowHasOutputFallback": False,
    "WFWorkflowImportQuestions": [], "WFWorkflowOutputContentItemClasses": [],
    "WFWorkflowActions": actions,
}

os.makedirs(args.out, exist_ok=True)
unsigned = os.path.join(args.out, f"{args.name}.unsigned.shortcut")
signed = os.path.join(args.out, f"{args.name}.shortcut")
with open(unsigned, "wb") as f:
    plistlib.dump(workflow, f, fmt=plistlib.FMT_BINARY)
subprocess.run(["shortcuts", "sign", "--mode", "anyone", "--input", unsigned, "--output", signed], check=True)
os.remove(unsigned)
subprocess.run(["open", signed], check=True)
print(f"opened {signed} — click Add in Shortcuts; it syncs to iPhone/iPad via iCloud")
