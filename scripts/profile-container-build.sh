#!/usr/bin/env bash
# Manual CI benchmark on a disposable runner. No exported cache, tag or artifact.
set -euo pipefail

version=$1
case "$version" in
  baseline|proposed) ;;
  *) exit 2 ;;
esac
base=$(git merge-base "$2" HEAD)
head=$(git rev-parse HEAD)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/source"
git archive HEAD | tar -xf - -C "$work/source"
if [[ "$version" == baseline ]]; then
  git show "$base:Dockerfile" > "$work/source/Dockerfile"
fi
cd "$work/source"

printf '### %s Dockerfile\n\nBase %s · Source %s\n\n' "$version" "$base" "$head" | tee -a "$GITHUB_STEP_SUMMARY"
printf '| Build | Wall (s) | Frozen install |\n| --- | ---: | --- |\n' | tee -a "$GITHUB_STEP_SUMMARY"
profile_build() {
  local scenario=$1 commit=$2 start=$SECONDS install
  docker buildx build --progress=plain --platform linux/amd64 --output=type=cacheonly \
    --build-arg ATHLETE_PANEL_COMMIT="$commit" . 2>&1 | tee "$work/build.log"
  install=$(awk '
    /] RUN pnpm install --frozen-lockfile/ { step = $1 }
    $2 == "DONE" { result[$1] = $3 }
    $2 == "CACHED" { result[$1] = "cached" }
    END { print result[step] }
  ' "$work/build.log")
  printf '| %s | %s | %s |\n' "$scenario" "$((SECONDS-start))" "$install" | tee -a "$GITHUB_STEP_SUMMARY"
  if [[ "$scenario" == warm || ( "$version" == proposed && "$scenario" == app-only ) ]]; then
    [[ "$install" == cached ]] || { echo "Expected frozen install cache hit on $scenario"; exit 1; }
  elif [[ "$scenario" == app-only && "$install" == cached ]]; then
    # A future baseline may already keep the install across revisions.
    return
  else
    [[ "$install" =~ ^[0-9.]+s$ ]] || { echo "Expected measured frozen install on $scenario"; exit 1; }
  fi
}
profile_build cold "$head"
profile_build warm "$head"
# Model the revision change on an app edit. Hold it constant for the lockfile
# edit to isolate invalidation of the frozen install without changing versions.
printf '\n// Synthetic container profiling edit.\n' >> apps/web/app/layout.tsx
revision=$(git hash-object apps/web/app/layout.tsx)
profile_build app-only "$revision"
printf '\n# Synthetic lockfile input change.\n' >> pnpm-lock.yaml
profile_build lockfile "$revision"
