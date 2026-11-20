#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "${GITHUB_ACTIONS:-}" != "true" || -z "${GH_TOKEN:-}" || -z "${GITHUB_REPOSITORY:-}" ]]; then
  echo "This publisher runs only in GitHub Actions with GH_TOKEN." >&2
  exit 2
fi

repository_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
work_directory="$(mktemp -d)"
trap 'rm -rf -- "$work_directory"' EXIT
cd "$repository_root"

git fetch --force --tags origin main:refs/remotes/origin/main
mapfile -t release_tags < <(git tag --list 'v*' | sort -V)
previous_tag=""

for tag in "${release_tags[@]}"; do
  if [[ ! "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    continue
  fi

  commit="$(git rev-list -n 1 "$tag")"
  if ! git merge-base --is-ancestor "$commit" refs/remotes/origin/main; then
    echo "Skipping $tag: tag target is not reachable from main."
    continue
  fi
  if git cat-file -e "${tag}:CHANGELOG.md" 2>/dev/null &&
     ! git show "${tag}:CHANGELOG.md" | grep -Fqx "### $tag"; then
    echo "CHANGELOG.md at $tag is missing its version entry." >&2
    exit 1
  fi
  if gh release view "$tag" --repo "$GITHUB_REPOSITORY" >/dev/null 2>&1; then
    echo "Already published: $tag"
    previous_tag="$tag"
    continue
  fi

  echo "Validating and packaging $tag from $commit"
  source_directory="$work_directory/source-$tag"
  asset_directory="$work_directory/assets-$tag"
  mkdir -p "$source_directory" "$asset_directory"
  git archive "$tag" | tar -xf - -C "$source_directory"

  (
    cd "$source_directory"
    unformatted="$(gofmt -l go)"
    if [[ -n "$unformatted" ]]; then
      printf 'Unformatted Go files in %s:\n%s\n' "$tag" "$unformatted" >&2
      exit 1
    fi
    GO111MODULE=off go vet ./go/...
    GO111MODULE=off go test ./go/...
    node --check nodejs/js/gma.js
    if [[ -f nodejs/js/example.js ]]; then node --check nodejs/js/example.js; fi
    if [[ -f nodejs/js/gma.test.js ]]; then node --test nodejs/js/gma.test.js; fi
  )

  ts_files=("$source_directory/nodejs/typescript/gma.ts")
  if [[ -f "$source_directory/nodejs/typescript/example.ts" ]]; then
    ts_files+=("$source_directory/nodejs/typescript/example.ts")
  fi
  "$repository_root/node_modules/.bin/tsc" --noEmit --strict --target ES2022 \
    --module Node16 --moduleResolution Node16 --types node \
    --typeRoots "$repository_root/node_modules/@types" "${ts_files[@]}"

  export RELEASE_COMMIT="$commit"
  export SOURCE_DATE_EPOCH="$(git show -s --format=%ct "$commit")"
  bash "$repository_root/scripts/release/package-release.sh" "$source_directory" "$tag" "$asset_directory"

  notes_json="$work_directory/generated-$tag.json"
  notes_file="$work_directory/notes-$tag.md"
  if git cat-file -e "${tag}:.github/release.yml" 2>/dev/null; then
    notes_args=(
      --method POST
      "repos/$GITHUB_REPOSITORY/releases/generate-notes"
      -f "tag_name=$tag"
      -f "target_commitish=$commit"
      -f 'configuration_file_path=.github/release.yml'
    )
    if [[ -n "$previous_tag" ]]; then
      notes_args+=(-f "previous_tag_name=$previous_tag")
    fi
    gh api "${notes_args[@]}" > "$notes_json"
    node "$repository_root/scripts/release/build-notes.mjs" "$notes_json" "$notes_file" "$tag" "$previous_tag"
  else
    node "$repository_root/scripts/release/build-notes.mjs" - "$notes_file" "$tag" "$previous_tag"
  fi

  gh release create "$tag" --repo "$GITHUB_REPOSITORY" --verify-tag \
    --title "GMA API SDK $tag" --notes-file "$notes_file" \
    "$asset_directory/gma-api-sdk-$tag-javascript.tar.gz" \
    "$asset_directory/gma-api-sdk-$tag-typescript.tar.gz" \
    "$asset_directory/gma-api-sdk-$tag-go.tar.gz" \
    "$asset_directory/SHA256SUMS.txt"
  previous_tag="$tag"
done
