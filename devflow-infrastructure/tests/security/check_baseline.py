from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
COMPOSE = '\n'.join(path.read_text() for path in sorted((ROOT/'docker').glob('compose*.yaml')))

class InfrastructureBoundaries(unittest.TestCase):
    def test_no_automatic_cloud_apply(self):
        for path in (ROOT/'scripts').glob('*.sh'):
            self.assertNotIn('terraform apply', path.read_text(), str(path))
    def test_no_public_data_ports(self):
        self.assertNotIn('5432:5432',COMPOSE)
        self.assertNotIn('5672:5672',COMPOSE)
        self.assertIn('127.0.0.1:',COMPOSE)
    def test_external_data_authority(self):
        self.assertIn('../../devflow-data-platform',COMPOSE)
        self.assertNotIn('business-migrate:',COMPOSE)
        self.assertNotIn('ai-migrate:',COMPOSE)
        self.assertFalse((ROOT/'docker/postgres/initdb').exists())

if __name__ == '__main__': unittest.main()
