"""No Google credentials, files, or network used."""
import json
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch


class CheckFolder(unittest.TestCase):
    def test_only_exact_private_writable_folder(self):
        check = runpy.run_path("scripts/check-backup-folder.py")["check"]
        folder = "synthetic_folder"
        metadata = dict(id=folder, name="DUMICH COO — BACKUP", shared=False, trashed=False,
                        mimeType="application/vnd.google-apps.folder", capabilities=dict(canAddChildren=True))
        with tempfile.TemporaryDirectory() as tmp, patch("http.client.HTTPSConnection") as https:
            config = Path(tmp) / "fixture.conf"
            config.write_text('[coobackup]\nroot_folder_id = ' + folder +
                              '\ntoken = {"access_token":"synthetic"}\n', encoding="utf-8")
            response = https.return_value.getresponse.return_value
            response.status = 200
            response.read.return_value = json.dumps(metadata).encode()
            self.assertTrue(check(config))
            https.assert_called_with("www.googleapis.com", timeout=15)
            for change in (dict(id="other"), dict(name="other"), dict(shared=True),
                           dict(mimeType="application/pdf"), dict(trashed=True),
                           dict(capabilities=dict(canAddChildren=False))):
                response.read.return_value = json.dumps({**metadata, **change}).encode()
                self.assertFalse(check(config))
            response.status = 302
            self.assertFalse(check(config))


if __name__ == "__main__":
    unittest.main()
