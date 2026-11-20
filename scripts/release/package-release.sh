#!/usr/bin/env bash
set -Eeuo pipefail

if [[ $# -ne 3 ]]; then
  echo "Usage: $0 SOURCE_DIRECTORY vX.Y.Z OUTPUT_DIRECTORY" >&2
  exit 2
fi

source_directory="$(realpath -- "$1")"
tag="$2"
output_directory="$(realpath -m -- "$3")"

if [[ ! "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Release tag must be vX.Y.Z." >&2
  exit 2
fi
if [[ ! -d "$source_directory" || "$output_directory" == "$source_directory" ]]; then
  echo "Source and output directories must be distinct." >&2
  exit 2
fi

staging_directory="$(mktemp -d)"
trap 'rm -rf -- "$staging_directory"' EXIT
mkdir -p "$output_directory"

release_commit="${RELEASE_COMMIT:-unknown}"
release_epoch="${SOURCE_DATE_EPOCH:-0}"
asset_names=()

for language in javascript typescript go; do
  case "$language" in
    javascript) source_path="nodejs/js"; source_file="gma.js"; example_file="example.js" ;;
    typescript) source_path="nodejs/typescript"; source_file="gma.ts"; example_file="example.ts" ;;
    go) source_path="go"; source_file="gma.go"; example_file="example/main.go" ;;
  esac

  for required in LICENSE README.md api/README.md "$source_path/README.md" "$source_path/$source_file"; do
    if [[ ! -f "$source_directory/$required" ]]; then
      echo "Missing release source: $required" >&2
      exit 1
    fi
  done

  archive_root="gma-api-sdk-${tag}-${language}"
  package_directory="$staging_directory/$archive_root"
  mkdir -p "$package_directory/$source_path"
  cp -- "$source_directory/LICENSE" "$source_directory/README.md" "$package_directory/"
  cp -R -- "$source_directory/api" "$package_directory/"
  if [[ -f "$source_directory/CHANGELOG.md" ]]; then
    cp -- "$source_directory/CHANGELOG.md" "$package_directory/"
  fi
  cp -- "$source_directory/$source_path/README.md" "$source_directory/$source_path/$source_file" "$package_directory/$source_path/"
  if [[ -f "$source_directory/$source_path/$example_file" ]]; then
    mkdir -p "$package_directory/$source_path/$(dirname "$example_file")"
    cp -- "$source_directory/$source_path/$example_file" "$package_directory/$source_path/$example_file"
  fi
  printf '{"name":"gma-api-sdk","version":"%s","language":"%s","commit":"%s"}\n' \
    "${tag#v}" "$language" "$release_commit" > "$package_directory/RELEASE-MANIFEST.json"

  asset_name="${archive_root}.tar.gz"
  tar --sort=name --mtime="@$release_epoch" --owner=0 --group=0 --numeric-owner \
    -C "$staging_directory" -cf - "$archive_root" | gzip -n > "$output_directory/$asset_name"
  asset_names+=("$asset_name")
  rm -rf -- "$package_directory"
done

(
  cd "$output_directory"
  sha256sum "${asset_names[@]}" > SHA256SUMS.txt
)
printf 'Packaged %s: %s\n' "$tag" "${asset_names[*]}"
