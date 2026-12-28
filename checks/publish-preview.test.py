"""Pure mocked API tests; never call GitHub or publish a release."""
import importlib.util
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location("publish_preview",Path(__file__).with_name("publish-preview.py"))
publish=importlib.util.module_from_spec(spec)
spec.loader.exec_module(publish)


class PublishTests(unittest.TestCase):
    def test_404_json_is_not_tag_sha(self):
        failure=subprocess.CompletedProcess([],1,'{"message":"Not Found","status":"404"}',"gh: Not Found (HTTP 404)")
        with patch.object(publish.subprocess,"run",return_value=failure):
            self.assertIsNone(publish.tag_sha("owner/repo","v2.0.10-preview.11"))
    def test_403_is_not_missing(self):
        failure=subprocess.CompletedProcess([],1,'{"message":"Forbidden"}',"gh: Forbidden (HTTP 403)")
        with patch.object(publish.subprocess,"run",return_value=failure):
            with self.assertRaisesRegex(RuntimeError,"403"):
                publish.tag_sha("owner/repo","v2.0.10-preview.11")
    def test_recover_only_exact_successful_three_builds(self):
        source="a"*40
        run={"head_sha":source,"head_branch":"main","name":"Publish verified desktop preview","path":".github/workflows/auto-preview-release.yml","status":"completed","conclusion":"failure","repository":{"full_name":"owner/repo"}}
        names=["prepare","verify / linux","build / build (windows-latest, windows-x64, nsis)","build / build (ubuntu-22.04, linux-x64, deb)","build / build (macos-26, mac-arm64, app)"]
        jobs={"jobs":[{"name":n,"conclusion":"success"} for n in names]+[{"name":"publish","conclusion":"failure"}]}
        with patch.object(publish,"api",side_effect=[run,jobs]):
            self.assertEqual(publish.recover_run("owner/repo",{"run_id":42,"source_sha":source}),(source,42))
        jobs["jobs"][4]["name"]="build / build (macos-15, mac-arm64, app)"
        with patch.object(publish,"api",side_effect=[run,jobs]):
            self.assertEqual(publish.recover_run("owner/repo",{"run_id":42,"source_sha":source}),(source,42))
        jobs["jobs"][2]["conclusion"]="failure"
        with patch.object(publish,"api",side_effect=[run,jobs]):
            with self.assertRaisesRegex(ValueError,"all three"):
                publish.recover_run("owner/repo",{"run_id":42,"source_sha":source})


if __name__=="__main__":
    unittest.main()
