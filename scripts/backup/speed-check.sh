#!/usr/bin/env bash
# Read-only speed check of the production server (run over ssh by restore-drill.yml).
# Prints the machine, memory/swap paging, container usage, the slowest API requests of the last
# 48 hours from the backend's request log (record ids hidden, query strings dropped) and how the
# database tables are read. Changes nothing; database queries run in a READ ONLY transaction.
set -u
APP=z9m1c1i9nr6kbyo4qn0vuv1b

echo "--- machine"
echo "cpus: $(nproc)  $(grep -m1 'model name' /proc/cpuinfo | cut -d: -f2)"
echo "product: $(cat /sys/class/dmi/id/sys_vendor 2>/dev/null) $(cat /sys/class/dmi/id/product_name 2>/dev/null)"
echo "load (1/5/15 min): $(cut -d' ' -f1-3 /proc/loadavg)   up: $(uptime -p)"
free -m

echo "--- paging now (si/so = swap in/out per second, wa = % time waiting on disk)"
vmstat 1 5

echo "--- containers now (name, CPU, memory)"
docker stats --no-stream --format '{{.Name}}  {{.CPUPerc}}  {{.MemUsage}}' | sed -E "s/-${APP}(-[0-9]+)?//" | head -20

b=$(docker ps --format '{{.Names}}' | grep "^backend-${APP}" | head -1)
echo "--- backend: started $(docker inspect -f '{{.State.StartedAt}}' "$b")  restarts $(docker inspect -f '{{.RestartCount}}' "$b")"

req=$(mktemp)
# Request log lines: {"ts":"...","method":"GET","path":"/api/v1/...","status":200,"ms":35,...}
# (production logs may be JSON lines with the message escaped: \" is read as ")
docker logs --since 48h "$b" 2>&1 \
  | sed -e 's/\x1b\[[0-9;]*m//g' -e 's/\\"/"/g' \
  | grep -oE '"ts":"[^"]+","method":"[A-Z]+","path":"[^"]*","status":[0-9]+,"ms":[0-9]+' \
  | sed -E 's/"ts":"([^"]+)","method":"([A-Z]+)","path":"([^"?]*)[^"]*","status":([0-9]+),"ms":([0-9]+)/\1 \2 \3 \4 \5/' \
  | sed -E 's#/c[a-z0-9]{20,}#/<id>#g; s#/[0-9a-f]{8}-[0-9a-f-]{27}#/<id>#g; s#/(RCP|REP|R|PO|INV|D|S)-[A-Z0-9-]+#/<no>#g' \
  > "$req"
echo "requests logged in the last 48 h: $(wc -l < "$req")"

echo "--- slowest 25 single requests (ms, method, path, status, time UTC)"
sort -k5 -n -r "$req" | head -25 | awk '{printf "%7d ms  %-6s %s  %s  %s\n", $5, $2, $3, $4, $1}'

echo "--- per endpoint with 3+ calls: count, average ms, slowest ms (top 25 by average)"
awk '{k=$2" "$3; n[k]++; t[k]+=$5; if ($5>m[k]) m[k]=$5}
     END {for (k in n) if (n[k]>=3) printf "%6d calls  avg %6d  max %6d  %s\n", n[k], t[k]/n[k], m[k], k}' "$req" \
  | sort -k4 -n -r | head -25

echo "--- requests slower than 2 s, per hour (UTC; Bangkok = +7)"
awk '$5>2000 {print substr($1,1,13)}' "$req" | sort | uniq -c | tail -24
rm -f "$req"

pg=$(docker ps --format '{{.Names}}' | grep "^postgres-${APP}" | head -1)
echo "--- database"
docker exec -i "$pg" psql -U fixitpro -d fixitpro -A -F ' | ' -v ON_ERROR_STOP=0 <<'SQL'
BEGIN READ ONLY;
SELECT pg_size_pretty(pg_database_size(current_database())) AS db_size;
SELECT coalesce(state, '?') AS state, count(*) FROM pg_stat_activity WHERE datname = current_database() GROUP BY 1;
-- tables read most by full scans (a missing index shows here)
SELECT relname, seq_scan, seq_tup_read, idx_scan, n_live_tup FROM pg_stat_user_tables ORDER BY seq_tup_read DESC LIMIT 12;
SELECT CASE WHEN to_regclass('pg_stat_statements') IS NULL THEN 'pg_stat_statements: not installed' ELSE 'pg_stat_statements: installed' END AS stats;
ROLLBACK;
SQL
exit 0
