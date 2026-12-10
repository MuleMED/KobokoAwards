#!/usr/bin/env bash
# Exercises the running API end to end (admin, public, voter) and deletes what it created.
# Usage: scripts/smoke-test.sh   (API on :8080 with DEV_VOTER_LOGIN=true, super admin from .env)
#        API=http://localhost:3100 ENV_FILE=../.env scripts/smoke-test.sh   (through the website, e.g. Docker)
set -uo pipefail
cd "$(dirname "$0")/.."
B=${API:-http://localhost:8080}/api/v1
ENV_FILE=${ENV_FILE:-.env}
EMAIL=$(grep '^KEA_SUPERADMIN_EMAIL=' $ENV_FILE | cut -d= -f2-)
PW=$(grep '^KEA_SUPERADMIN_PASSWORD=' $ENV_FILE | cut -d= -f2-)
TMP=$(mktemp -d); A=$TMP/admin.jar; V=$TMP/voter.jar
j() { python3 -c "import sys,json;d=json.load(sys.stdin);print($1)"; }
T=$(curl -s -c $A -b $A $B/auth/admin/csrf | j 'd["csrf_token"]')
H=(-H "X-CSRF-Token: $T" -H "Content-Type: application/json")
echo "bad csrf: $(curl -s -o /dev/null -w '%{http_code}' -b $A -X POST $B/auth/admin/login -H 'Content-Type: application/json' -d '{}')"
echo "wrong pw: $(curl -s -o /dev/null -w '%{http_code}' -c $A -b $A "${H[@]}" -X POST $B/auth/admin/login -d '{"email":"nobody@example.invalid","password":"nope-nope-nope"}')"
curl -s -c $A -b $A "${H[@]}" -X POST $B/auth/admin/login -d "{\"email\":\"$EMAIL\",\"password\":\"$PW\"}" | j 'd["role"]'
echo "editions(empty): $(curl -s -b $A $B/admin/editions | j 'd["total"]')"
E=$(curl -s -b $A "${H[@]}" -X POST $B/admin/editions -d '{"name":"KEA Smoke Test 2026","year":2026,"description":"smoke"}' | j 'd["id"]+" "+d["slug"]+" "+d["voting_state"]')
echo "edition: $E"; E=${E%% *}
echo "dup slug: $(curl -s -o /dev/null -w '%{http_code}' -b $A "${H[@]}" -X POST $B/admin/editions -d '{"name":"KEA Smoke Test 2026","year":2026}')"
C=$(curl -s -b $A "${H[@]}" -X POST $B/admin/editions/$E/categories -d '{"name":"Best Smoke Artist","nominee_kind":"artist"}' | j 'd["id"]')
N1=$(curl -s -b $A "${H[@]}" -X POST $B/admin/categories/$C/nominees -d '{"name":"Smoke Artist One","bio":"x","details":[]}' | j 'd["id"]')
N2=$(curl -s -b $A "${H[@]}" -X POST $B/admin/categories/$C/nominees -d '{"name":"Smoke Artist Two","work_title":"Song"}' | j 'd["id"]')
curl -s -o /dev/null -w "reorder %{http_code}\n" -b $A "${H[@]}" -X PUT $B/admin/categories/$C/nominees/order -d "{\"ids\":[\"$N2\",\"$N1\"]}"
curl -s -b $A "${H[@]}" -X PATCH $B/admin/nominees/$N1 -d '{"bio":"Updated bio"}' | j 'd["bio"], d["display_order"]'
curl -s -b $A "${H[@]}" -X POST $B/admin/editions/$E/sponsors -d '{"name":"Smoke Sponsor","tier":"gold","visible":true,"website_url":"https://example.org"}' | j 'd["tier"]'
P=$(curl -s -b $A "${H[@]}" -X POST $B/admin/editions/$E/posts -d '{"title":"Smoke post","body":"Hello","post_type":"news","status":"published","visibility":"public","pinned":false,"excerpt":null,"cover_image_url":null,"publish_at_utc":null,"slug":""}' | j 'd["id"]')
echo "post: $P"
curl -s -b $A "${H[@]}" -X POST $B/admin/editions/$E/voting -d '{"state":"open"}' | j 'd["voting_state"]'
echo "-- public"
curl -s "$B/public/vote-pages" | j '[(x["slug"],x["state"]) for x in d["items"]]'
curl -s "$B/public/voting/status" | j 'd["name"], d["state"], d["google_sign_in_available"]'
curl -s "$B/public/voting/nominees?category_id=$C" | j '[x["name"] for x in d["items"]]'
curl -s "$B/public/editions/$E/sponsors" | j '[x["level"] for x in d["items"]]'
curl -s "$B/public/editions/$E/journal" | j '[x["title"] for x in d["items"]]'
curl -s "$B/public/content" | j '[x["content_key"] for x in d["items"]]'
echo "-- voter"
echo "me signed out: $(curl -s -o /dev/null -w '%{http_code}' $B/auth/voter/me)"
curl -s -o /dev/null -w "google start %{http_code} -> %{redirect_url}\n" -c $V -b $V "$B/auth/voter/google/start?return=/vote/kea-smoke-test-2026"
curl -s -b $V $B/auth/voter/me | j 'd["email"]'
VT=$(curl -s -c $V -b $V $B/auth/voter/csrf | j 'd["csrf_token"]')
curl -s -b $V "$B/voter/voting/eligibility?category_id=$C" | j 'd["can_vote"], d["reason"]'
VOTE=$(curl -s -b $V -H "X-CSRF-Token: $VT" -H "Idempotency-Key: k1" -H "Content-Type: application/json" -X POST $B/voter/voting/votes -d "{\"category_id\":\"$C\",\"nominee_id\":\"$N1\"}")
echo "vote: $VOTE"; VID=$(echo $VOTE | j 'd["vote_id"]')
BODY="{\"category_id\":\"$C\",\"nominee_id\":\"$N2\"}"
echo "same key again: $(curl -s -o /dev/null -w '%{http_code}' -b $V -H "X-CSRF-Token: $VT" -H "Idempotency-Key: k1" -H "Content-Type: application/json" -X POST $B/voter/voting/votes -d "$BODY") (201 = original vote returned)"
echo "second vote within 24h: $(curl -s -o /dev/null -w '%{http_code}' -b $V -H "X-CSRF-Token: $VT" -H "Idempotency-Key: k2" -H "Content-Type: application/json" -X POST $B/voter/voting/votes -d "$BODY") (409 = blocked)"
curl -s -b $V $B/voter/voting/confirmation/$VID | j 'd["nominee"]'
curl -s "$B/editions/$E/public/tallies" | j '[(x["nominee"],x["votes"],x["percentage"]) for x in d["items"]]'
echo "-- admin views"
curl -s -b $A $B/admin/editions/$E/stats | j 'd["total_votes"], d["voters"], len(d["votes_by_hour"])'
curl -s -b $A $B/admin/editions/$E/voters | j '[(x["email"],x["votes"]) for x in d["items"]]'
VOTER=$(curl -s -b $A $B/admin/editions/$E/voters | j 'd["items"][0]["id"]')
curl -s -b $A "${H[@]}" -X PATCH $B/admin/voters/$VOTER -d '{"status":"blocked"}' | j 'd["status"]'
echo "me after block: $(curl -s -o /dev/null -w '%{http_code}' -b $V $B/auth/voter/me)"
curl -s -b $A "${H[@]}" -X PATCH $B/admin/voters/$VOTER -d '{"status":"active"}' | j 'd["status"]'
curl -s -b $A "${H[@]}" -X POST $B/admin/editions/$E/winners/publish | j 'd["winners_published"]'
curl -s "$B/public/editions/$E/winners" | j 'd["published"], [x["nominee"] for x in d["items"]]'
curl -s -b $A "${H[@]}" -X PATCH $B/admin/site-profile -d '{"instagram_url":"not a url"}' | j 'd["error"]["code"]'
echo "unknown edition: $(curl -s -o /dev/null -w '%{http_code}' -b $A $B/admin/editions/not-a-uuid/stats)"
echo "signed out admin: $(curl -s -o /dev/null -w '%{http_code}' $B/admin/editions)"
echo "-- theme, live event, sponsors, gallery, danger zone"
curl -s -b $A "${H[@]}" -X PATCH $B/admin/editions/$E -d '{"theme_template":"progress","theme_background":"ocean","theme_bg_color":"#343C56","event_title":"2026 Live Event","event_at_utc":"2027-02-07T16:00:00Z","watch_url":"https://youtube.com/@kea"}' | j 'd["theme_template"],d["theme_bg_color"],d["event_at_utc"]'
echo "bad colour: $(curl -s -b $A "${H[@]}" -X PATCH $B/admin/editions/$E -d '{"theme_bg_color":"red"}' | j 'd["error"]["code"]')"
curl -s "$B/public/voting/status?vote_page=kea-smoke-test-2026" | j 'd["theme"]["template"], d["event"]["title"]'
curl -s -o /dev/null -b $A "${H[@]}" -X POST $B/admin/editions/$E/sponsors -d '{"name":"Smoke Sponsor","tier":"sponsor"}'
curl -s -o /dev/null -b $A "${H[@]}" -X POST $B/admin/editions/$E/sponsors -d '{"name":"Smoke Partner","tier":"partner"}'
echo "sponsor order: $(curl -s "$B/public/editions/$E/sponsors" | j '[(x["name"],x["level"]) for x in d["items"]]')"
G=$(curl -s -b $A "${H[@]}" -X POST $B/admin/gallery -d '{"image_url":"/awards-stage.jpg","title":"Smoke photo"}' | j 'd["id"]')
echo "public gallery: $(curl -s "$B/public/content" | j '[len(x["body"]["items"]) for x in d["items"] if x["content_key"]=="public.gallery"]')"
echo "gallery delete: $(curl -s -o /dev/null -w '%{http_code}' -b $A "${H[@]}" -X DELETE $B/admin/gallery/$G)"
echo "clear votes, wrong password: $(curl -s -b $A "${H[@]}" -X POST $B/admin/editions/$E/clear/votes -d '{"password":"wrong"}' | j 'd["error"]["code"]')"
echo "clear votes: $(curl -s -b $A "${H[@]}" -X POST $B/admin/editions/$E/clear/votes -d "{\"password\":\"$PW\"}")"
echo "-- cleanup"
echo "delete edition without password: $(curl -s -b $A "${H[@]}" -X DELETE $B/admin/editions/$E | j 'd["error"]["code"]')"
echo "delete edition: $(curl -s -o /dev/null -w '%{http_code}' -b $A "${H[@]}" -X DELETE $B/admin/editions/$E -d "{\"password\":\"$PW\"}")"
echo "delete post: $(curl -s -o /dev/null -w '%{http_code}' -b $A "${H[@]}" -X DELETE $B/admin/posts/$P)"
rm -rf "$TMP"
