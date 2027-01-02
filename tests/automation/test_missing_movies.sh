#!/usr/bin/env bash
# A copy of the game without VIDEO.HQR runs without its movies, and tells the player once.
#
# Boots to the title menu four times with one user folder: without the bank (told, and the title
# comes up after it), again (not told twice), with a bank (the note is taken back), and without it
# again (told again).
#
# Local-only: needs retail data and a build; skips cleanly otherwise.
# Tier: small
TESTNAME=missing_movies
. "$(dirname "$0")/lib.sh"
precheck
software_renderer

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"; _lib_cleanup' EXIT

# No disc image either: the engine reads the movies out of one.
mkdir -p "$tmp/without" "$tmp/with/VIDEO" "$tmp/user"
for f in "$LBA2_GAME_DIR"/*; do
    case "$(basename "$f" | tr '[:upper:]' '[:lower:]')" in
    video | lba2.cfg | *.gog | *.iso | *.bin | *.img | *.cue | *.dat) continue ;;
    esac
    ln -s "$f" "$tmp/without/$(basename "$f")" 2>/dev/null || true
    ln -s "$f" "$tmp/with/$(basename "$f")" 2>/dev/null || true
done
[ -e "$LBA2_GAME_DIR/LBA2.HQR" ] || [ -e "$LBA2_GAME_DIR/lba2.hqr" ] || skip "needs the game's files outside a disc image"
[ -e "$tmp/without/LBA2.HQR" ] || [ -e "$tmp/without/lba2.hqr" ] ||
    skip "cannot symlink the game data (needs privileges on Windows)"
echo bank >"$tmp/with/VIDEO/VIDEO.HQR" # looked for, never opened here

run=0
# boot <without|with> <told|silent> <value lba2.cfg must hold, or ->
boot() {
    run=$((run + 1))
    ctl --game-dir "$(engine_path "$tmp/$1")" --user-dir "$(engine_path "$tmp/user")" --fixed-dt 16 --boot title \
        --exec 'waitfor title; onscreen; exit' --tick 20 --exit >"$tmp/out" 2>&1 </dev/null ||
        fail "run $run ($1): the title never came up: $(tail -2 "$tmp/out")"
    grep '^\[control\] onscreen: menu Game menu' "$tmp/out" >/dev/null || fail "run $run ($1): not at the title"
    grep 'the player was told' "$tmp/out" >/dev/null && said=told || said=silent
    [ "$said" = "$2" ] || fail "run $run ($1): $said, want $2"
    got="$(tr -d '\r' <"$tmp/user/lba2.cfg" | sed -n 's/^MoviesMissingTold: *//p')"
    [ "${got:--}" = "$3" ] || fail "run $run ($1): MoviesMissingTold is '${got:--}', want '$3'"
}

boot without told 1
boot without silent 1
boot with silent 0
boot without told 1

pass "told once, again only after the movies had been back"
