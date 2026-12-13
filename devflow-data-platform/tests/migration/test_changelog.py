import shutil

import pytest
from devflow_data.changelog import validate_changelog
from devflow_data.validators import root


def test_explicit_changelog_and_checksums():
    assert validate_changelog() == 23


def test_historical_edit_is_rejected(tmp_path):
    for path in ("liquibase", "releases"):
        shutil.copytree(root() / path, tmp_path / path)
    path = tmp_path / "liquibase/postgres/changelog/changes/0002_business_base.sql"
    path.write_text(path.read_text() + "-- altered historical file\n")
    with pytest.raises(ValueError, match="checksum"):
        validate_changelog(tmp_path)
