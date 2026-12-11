#!/bin/sh
# Read-only verification of an already published, exact-digest worker/publisher pair.
set -eu
if [ "$#" -ne 3 ]; then
  echo 'Usage: verify-release-pair.sh WORKER_REGISTRY_DIGEST PUBLISHER_IMAGE_DIR PUBLISHER_REGISTRY_DIGEST' >&2
  exit 2
fi
worker_ref=$1
publisher_dir=$2
publisher_ref=$3
case "$worker_ref" in
  us-central1-docker.pkg.dev/free-map-router/frn-verifier-images/frn-preservation-worker@sha256:*) ;;
  *) echo 'BLOCKED: invalid worker repository' >&2; exit 2;;
esac
case "$publisher_ref" in
  us-central1-docker.pkg.dev/free-map-router/frn-verifier-images/frn-preservation-publisher@sha256:*) ;;
  *) echo 'BLOCKED: invalid publisher repository' >&2; exit 2;;
esac
python3 "$(dirname "$0")/test-image-pair-pin.py" "$publisher_dir/trusted-worker-image.txt" "$worker_ref"
# Registry inspection is read-only; never infer registry digests from local image IDs.
command -v gcloud >/dev/null || { echo 'BLOCKED: gcloud unavailable' >&2; exit 2; }
worker_digest=${worker_ref##*@}
publisher_digest=${publisher_ref##*@}
case "$worker_digest:$publisher_digest" in
  sha256:????????????????????????????????????????????????????????????????:sha256:????????????????????????????????????????????????????????????????) ;;
  *) echo 'BLOCKED: full image digests required' >&2; exit 2;;
esac
for ref in "$worker_ref" "$publisher_ref"; do
  expected=${ref##*@}
  actual=$(gcloud artifacts docker images describe "$ref" --project=free-map-router --format='value(image_summary.digest)') || { echo 'BLOCKED: registry image not found' >&2; exit 2; }
  if [ "$actual" != "$expected" ]; then
    echo 'BLOCKED: registry returned a different or missing digest' >&2
    exit 2
  fi
done
printf 'VERIFIED: exact worker pin and both registry digests match. No jobs changed.\n'
