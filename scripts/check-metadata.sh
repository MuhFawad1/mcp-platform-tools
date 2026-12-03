#!/usr/bin/env bash
# package.json and server.json must agree on the server name, the npm package and the
# version. With a tag argument (v1.2.3), the version must also match the tag.
set -euo pipefail
tag="${1:-}"
if ! jq -e -n --slurpfile p package.json --slurpfile s server.json --arg tag "${tag}" '
  $p[0] as $pkg | $s[0] as $srv
  | $srv.name == $pkg.mcpName
    and $srv.version == $pkg.version
    and all($srv.packages[]; .identifier == $pkg.name and .version == $pkg.version)
    and ($tag == "" or $tag == "v" + $pkg.version)' >/dev/null; then
  echo "package.json, server.json${tag:+ and tag ${tag}} disagree on name or version" >&2
  exit 1
fi
echo "package.json and server.json agree: $(jq -r '.name + "@" + .version' package.json) is $(jq -r .name server.json)"
