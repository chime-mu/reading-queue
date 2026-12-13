#!/usr/bin/env python3
"""Generate the "Reading capture" Shortcut as a signed .shortcut file and open it for import.

    READING_CAPTURE_URL=http://<app host>:4321 python3 tools/reading-capture-shortcut.py
    python3 tools/reading-capture-shortcut.py --url http://<app host>:4321 [--name "Reading capture"] [--out dir]

Share-sheet shortcut: POSTs {"url": <links>, "device": <Device Name>} to <url>/api/capture on
the reading app and shows the app's answer ("Saved …" / "Not saved: …") as a notification.
The app's address is never in this file (the repo is public): pass it in.

Every action input is a WFTextTokenString template on purpose: bare attachments and implicit
previous-output chaining are silently ignored by Shortcuts when importing generated files
(macOS/iOS 26).

Before 2026-12 this Shortcut appended to capture-<device>.txt in iCloud Drive; that wrote a
file on every share and asked for permission each time. The processor still reads those files.
"""
import argparse
import os
import plistlib
import subprocess
import uuid

ap = argparse.ArgumentParser()
ap.add_argument("--url", default=os.environ.get("READING_CAPTURE_URL", ""))
ap.add_argument("--name", default="Reading capture")
ap.add_argument("--out", default=os.path.expanduser("~/Downloads"))
ap.add_argument("--debug", action="store_true", help="end with an output of what was sent and the answer, for `shortcuts run --output-path`")
args = ap.parse_args()
if not args.url.startswith("http"):
    ap.error("give the reading app's base URL with --url or READING_CAPTURE_URL")
endpoint = args.url.rstrip("/") + "/api/capture"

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
