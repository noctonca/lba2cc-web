#!/bin/sh
# Builds the page and puts it on the gh-pages branch of a git remote, as one commit that
# replaces the last: packaging/web/publish.sh <remote>. GitHub Pages serves that branch.
# The source linked from the page must be pushed there too.
set -e
cd "$(dirname "$0")/../.."
remote=$(git remote get-url "${1:?usage: publish.sh <git remote>}")
git diff --quiet HEAD -- || { echo "commit your changes first: the page names its source commit" >&2; exit 1; }
# Only a plain GitHub address: it is printed in the page, so it must hold no token.
repo=$(echo "$remote" | sed -nE 's#^(git@github\.com:|https://github\.com/)([A-Za-z0-9._-]+/[A-Za-z0-9._-]+)$#\2#p' | sed 's/\.git$//')
[ -n "$repo" ] || { echo "not a plain GitHub address: remote $1" >&2; exit 1; }
case "$repo" in LBALab/*) echo "this replaces the remote's gh-pages branch; not for $repo" >&2; exit 1 ;; esac
SOURCE_URL=https://github.com/$repo
export SOURCE_URL
bash packaging/web/build.sh
commit=$(git rev-parse --short HEAD)
name=$(git config user.name)
email=$(git config user.email)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp -R out/web/. "$tmp"/
touch "$tmp/.nojekyll"
git -C "$tmp" init -q -b gh-pages
git -C "$tmp" add -A
git -C "$tmp" -c user.name="$name" -c user.email="$email" commit -q -m "Web build of $commit"
git -C "$tmp" push -q -f "$remote" gh-pages
echo "published $commit"
