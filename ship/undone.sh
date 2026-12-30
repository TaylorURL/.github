#!/usr/bin/env bash
# Refuses a pull request whose merge puts a file back the way it was before a recent commit on main,
# which silently undoes work that landed while every other check passes: a branch squashed from an
# old tree onto a moved main does exactly that. A pull request that names the commit it undoes, as
# `git revert` does, passes. Run from the repo top on GitHub's test merge of the pull request.
set -euo pipefail

# How far back main is read: its newest commits, no older than the days given.
COMMITS=30
DAYS=14

# The test merge's first parent is the tip of main it was built on. A shallow checkout grafts the
# parents away, so the raw commit is read for it.
base=$(git cat-file -p HEAD | awk '/^parent /{print $2; exit}')
if [ -z "$base" ]; then
  echo "HEAD has no parent, so there is nothing it could undo."
  exit 0
fi
git fetch --no-tags --quiet --depth=$((COMMITS + 2)) origin "$base"

said=""
if [ -n "${PR_NUMBER:-}" ]; then
  # Read now and not from the event, so running the check again after an edit reads the new text.
  said=$(gh api "repos/$REPO/pulls/$PR_NUMBER" --jq '.title + "\n" + (.body // "")')
  said+=$'\n'$(gh api "repos/$REPO/pulls/$PR_NUMBER/commits" --paginate --jq '.[].commit.message')
fi

blob() { git rev-parse -q --verify "$1:$2" 2>/dev/null || echo absent; }

declare -A undone
# A file the merge deletes is left out: taking out what a recent commit added is how a chart's old
# copies rotate and a retired job leaves, and a stale tree shows itself in the files it keeps. So is
# a file .gitattributes marks linguist-generated, which a build writes and may write back.
while IFS= read -r -d '' file; do
  now=$(blob HEAD "$file")
  [ "$now" != absent ] || continue
  case "$(git check-attr linguist-generated -- "$file")" in *": set" | *": true") continue ;; esac
  while IFS= read -r commit; do
    [ -n "$commit" ] || continue
    before=$(blob "$commit^" "$file")
    after=$(blob "$commit" "$file")
    [ "$before" != "$after" ] || continue
    if [ "$now" = "$before" ]; then
      undone[$commit]+="${undone[$commit]:+, }$file"
    fi
    break
  done < <(git log --first-parent --format=%H -n "$COMMITS" --since="$DAYS days ago" "$base" -- "$file")
done < <(git diff -z --name-only --no-renames "$base" HEAD)

fail=0
for commit in "${!undone[@]}"; do
  short=${commit:0:7}
  subject=$(git log -1 --format=%s "$commit")
  number=$(printf '%s' "$subject" | grep -oE '\(#[0-9]+\)$' | tr -dc '0-9' || true)
  named=0
  printf '%s' "$said" | grep -qiF "$short" && named=1
  if [ -n "$number" ] && printf '%s' "$said" | grep -qE "(^|[^0-9A-Za-z])#$number([^0-9]|\$)"; then
    named=1
  fi
  if [ "$named" -eq 1 ]; then
    echo "Undoes $short ($subject) and names it, so the undo is meant: ${undone[$commit]}"
    continue
  fi
  echo "::error title=ship:undone::This merge puts ${undone[$commit]} back the way it was before $short ($subject) landed on main, so it would undo that work."
  fail=1
done

if [ "$fail" -ne 0 ]; then
  echo "Build the branch again on the newest main (git rebase origin/main, or git merge --squash onto a fresh branch cut from it; never git reset --soft onto a main that moved). When the undo is meant, name the commit's short sha or pull request number in the pull request title, its body or a commit message."
  exit 1
fi
echo "Nothing that landed on main recently is undone."
