import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('release_gate', ROOT/'scripts/verify-data-release.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class ReleaseGate(unittest.TestCase):
    def setUp(self):
        self.manifest = dict(data_release='data-v0.1.0', migration_image_digest='sha256:'+'a'*64,
                             source_revision='working-tree:local')
        self.required = 'data-v0.1.0'
    def test_matching_release(self):
        self.assertTrue(module.verify(self.manifest,self.required,'local')['compatible'])
    def test_missing_data_reference(self):
        with self.assertRaises(ValueError): module.verify({},self.required,'local')
    def test_incompatible_release(self):
        with self.assertRaises(ValueError): module.verify({**self.manifest,'data_release':'data-v0.2.0'},self.required,'local')
    def test_shared_mutable_revision_denied(self):
        with self.assertRaises(ValueError): module.verify(self.manifest,self.required,'prod')
    def test_missing_required_release(self):
        with self.assertRaises(ValueError): module.verify(self.manifest,'','local')

if __name__ == '__main__': unittest.main()
