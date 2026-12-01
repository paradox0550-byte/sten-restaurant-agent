# DUMRAUF release process

To publish a version without a browser automation service:

1. Create a branch named `release/vX.Y.Z` from the exact commit intended for release.
2. Push at least one commit to that branch.
3. GitHub Actions creates a draft release tag at the triggering commit, runs validation and tests, builds both distribution archives, verifies their SHA-256 checksums, uploads the four release assets, and publishes the release.
4. The tag must match the `package.json` version.

A maintainer can also run the workflow manually with an existing tag.
