#!/usr/bin/env bash
# Fail closed unless every generated tag belongs to this repository owner's
# GHCR namespace. A fork must never push images to ghcr.io/koala73.
set -euo pipefail

owner="$(printf '%s' "${GITHUB_REPOSITORY_OWNER:?GITHUB_REPOSITORY_OWNER is required}" | tr '[:upper:]' '[:lower:]')"
repo="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is required}"
tags="${IMAGE_TAGS:?IMAGE_TAGS is required}"

if [ -z "${tags}" ]; then
  echo "::error::No image tags were generated; refusing to publish."
  exit 1
fi

expected_prefix="ghcr.io/${owner}/"
refused=0

while IFS= read -r tag; do
  [ -n "${tag}" ] || continue
  lowered="$(printf '%s' "${tag}" | tr '[:upper:]' '[:lower:]')"

  case "${lowered}" in
    "${expected_prefix}"*) ;;
    *)
      echo "::error::Refusing to publish ${tag}; this repository may only push to ${expected_prefix}*"
      refused=1
      continue
      ;;
  esac

  case "${lowered}" in
    ghcr.io/koala73/*)
      if [ "${repo}" != "koala73/worldmonitor" ]; then
        echo "::error::Refusing to publish ${tag} to the upstream koala73 namespace from ${repo}"
        refused=1
      fi
      ;;
  esac
done <<< "${tags}"

if [ "${refused}" -ne 0 ]; then
  exit 1
fi

echo "All image tags target ${expected_prefix}"
