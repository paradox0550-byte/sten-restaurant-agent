"""Private Drive metadata check. Never print tokens, IDs, or provider responses."""
import configparser
import http.client
import json
import re
import sys


def check(path):
    config = configparser.ConfigParser(interpolation=None)
    config.read(path)
    remote = config["coobackup"]
    folder = remote["root_folder_id"]
    token = json.loads(remote["token"])["access_token"]
    if not re.fullmatch(r"[A-Za-z0-9_-]{10,150}", folder) or not token:
        return False
    client = http.client.HTTPSConnection("www.googleapis.com", timeout=15)
    try:
        fields = "id,name,mimeType,shared,trashed,capabilities(canAddChildren)"
        client.request("GET", f"/drive/v3/files/{folder}?fields={fields}",
                       headers={"Authorization": "Bearer " + token})
        result = client.getresponse()
        if result.status != 200:
            return False
        data = json.loads(result.read(8192))
        return (data["id"] == folder and data["name"] == "DUMICH COO — BACKUP"
                and data["mimeType"] == "application/vnd.google-apps.folder"
                and data["shared"] is False and data["trashed"] is False
                and data["capabilities"]["canAddChildren"] is True)
    finally:
        client.close()


if __name__ == "__main__":
    try:
        sys.exit(0 if check(sys.argv[1]) else 1)
    except Exception:
        sys.exit(1)
