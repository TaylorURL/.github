#!/usr/bin/env bash
# Refuses AI attribution, and a commit under the owner's name that GitHub credits to anyone else. A
# pull request checks its commits, its title and text, and its opener, whose login stamps the squash
# commit; a push checks what it added, catching anything that skipped the pull request.
set -euo pipefail

# Every AI vendor is named, so claude[bot] is caught by "claude". A bare [bot]
# is not matched: it would refuse dependabot, which authors no prose.
ident='anthropic|claude|openai|codex|copilot|windsurf|devin|bard|githubcopilot|cursor\.(sh|com)'
# Anchored on the trailer, the phrase, or the link and address shapes a tool
# signs with, so a commit that discusses a vendor by name still lands: the
# default sign-offs carry "https://claude.ai/code" or "<noreply@anthropic.com>",
# and prose naming claude.ai as a place does not.
msg='co-?authored-?by:.*(claude|anthropic|codex|openai|copilot|gpt-|gemini|cursor|devin)'
msg+='|generated[[:space:]]+(with|by).*(claude|codex|openai|copilot|chatgpt)'
msg+='|(made|written|created|authored)[[:space:]]+(with|by)[[:space:]]+(claude|codex|chatgpt|copilot)'
msg+='|claude[-[:space:]]?session:|https?://claude\.ai|@anthropic\.com'
# GitHub credits a commit by its address alone, so a wrong address under the right name shows as no
# account, or as someone else's.
owner_name='^(trent|trenton|bradley)( |$)'
owner_login='bradley-t-t'
row='[.sha, (.author.login // "no account"), (.commit.author.name), (.commit.author.name + " <" + .commit.author.email + ">"), (.commit.committer.name + " <" + .commit.committer.email + ">"), (.commit.message | gsub("\n"; "\\n"))] | @tsv'

fail=0
refuse() {
  echo "::error title=ship:attribution::$1"
  fail=1
}

case "$EVENT" in
  pull_request)
    if printf '%s' "$OPENED_BY" | grep -qiE "$ident"; then
      refuse "Opened by $OPENED_BY, so the squash commit would land authored by an app. Reopen it with the owner's token."
    fi
    # A bot's text quotes other projects' release notes, so only a person's is read.
    if [[ "$OPENED_BY" != *"[bot]" ]]; then
      # Read now and not from the event, so running the check again after an edit reads the new text.
      text=$(gh api "repos/$REPO/pulls/$PR_NUMBER" --jq '.title + "\n" + (.body // "")')
      if grep -qiE "$msg" <<< "$text" || grep -qF $'\U0001F916' <<< "$text"; then
        refuse "The pull request's title or text carries AI attribution."
      fi
    fi
    gh api "repos/$REPO/pulls/$PR_NUMBER/commits" --paginate --jq ".[] | $row" > commits.tsv
    ;;
  push)
    # A new branch or a force push leaves no base to compare against, so the
    # head commit is read alone.
    if [ -z "${BEFORE:-}" ] || [ "$BEFORE" = "0000000000000000000000000000000000000000" ] ||
      ! gh api "repos/$REPO/compare/$BEFORE...$AFTER" --jq ".commits[] | $row" > commits.tsv 2>/dev/null; then
      gh api "repos/$REPO/commits/$AFTER" --jq "$row" > commits.tsv
    fi
    ;;
  *)
    exit 0
    ;;
esac

while IFS=$'\t' read -r sha login name author committer message; do
  [ -n "$sha" ] || continue
  if printf '%s' "$name" | grep -qiE "$owner_name" && [ "$login" != "$owner_login" ]; then
    refuse "${sha:0:8} is by $author, which GitHub credits to $login and not $owner_login. Commit again with the machine's own git settings."
  fi
  if printf '%s %s' "$author" "$committer" | grep -qiE "$ident"; then
    refuse "${sha:0:8} is authored or committed by an AI identity: $author / $committer"
  fi
  if printf '%s' "$message" | grep -qiE "$msg"; then
    refuse "${sha:0:8} carries AI attribution in its message."
  fi
  if printf '%s' "$message" | grep -qF $'\U0001F916'; then
    refuse "${sha:0:8} carries a robot mark in its message."
  fi
done < commits.tsv
rm -f commits.tsv

if [ "$fail" -ne 0 ]; then
  echo "AI attribution and a wrong commit address are forbidden on these repos. Nothing here is fixed by editing this check."
  exit 1
fi
echo "No AI attribution, and every commit is credited to the right account."
