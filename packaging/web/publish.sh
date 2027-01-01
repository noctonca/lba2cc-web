#!/bin/sh
# Builds the page and puts it on the gh-pages branch of a git remote, as one commit that
# replaces the last: packaging/web/publish.sh <remote>. GitHub Pages serves that branch.
# The source linked from the page must be pushed there too.
set -e
cd "$(dirname "$0")/../.."
remote=$(git remote get-url "${1:?usage: publish.sh <git remote>}")
git diff --quiet HEAD -- || { echo "commit your changes first: the page names its source commit" >&2; exit 1; }
SOURCE_URL=$(echo "$remote" | sed -e 's|^git@github.com:|https://github.com/|' -e 's|\.git$||')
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
