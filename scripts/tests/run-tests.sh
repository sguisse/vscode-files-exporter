#!/usr/bin/env bash

# Enable error stopping
set -e

# ==============================================================================
# Helper to get the absolute path to the directory where this script lives
# ==============================================================================
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
DEFAULT_TMP_ROOT="${TMPDIR:-/tmp}"
DEFAULT_TMP_ROOT="${DEFAULT_TMP_ROOT%/}"
TEST_WORKSPACE_DIR="${DEFAULT_TMP_ROOT}/vfe-tests-workspace"

# ==============================================================================
# Terminal Colors
# ==============================================================================
GREEN='\033[0;32m'
CYAN='\033[0;36m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

# ==============================================================================
# Argument Parsing
# ==============================================================================
KEEP_RESULTS=0
CUSTOM_WORKSPACE_DIR=""
FORWARD_ARGS=()

while [[ $# -gt 0 ]]; do
    case "$1" in
        --keep-results)
            KEEP_RESULTS=1
            shift
            ;;
        --keep-results-dir)
            if [[ -z "${2:-}" ]]; then
                echo -e "${RED}❌ ERROR: --keep-results-dir requires a directory path.${NC}"
                exit 1
            fi
            KEEP_RESULTS=1
            CUSTOM_WORKSPACE_DIR="$2"
            shift 2
            ;;
        *)
            FORWARD_ARGS+=("$1")
            shift
            ;;
    esac
done

if [[ -n "${CUSTOM_WORKSPACE_DIR}" ]]; then
    TEST_WORKSPACE_DIR="${CUSTOM_WORKSPACE_DIR}"
fi

# ==============================================================================
# Execution
# ==============================================================================
echo -e "${CYAN}======================================================================${NC}"
echo -e "${CYAN}🚀 LAUNCHING FILES-EXPORTER TEST SUITE${NC}"
echo -e "${CYAN}======================================================================${NC}"
echo -e "${YELLOW}Root Directory:${NC} ${ROOT_DIR}"
echo -e "${YELLOW}Python Version:${NC} $(python3 --version 2>&1 || python --version 2>&1)"

if [[ $KEEP_RESULTS -eq 1 ]]; then
    export KEEP_TEST_WORKSPACE="1"
    export TEST_WORKSPACE_DIR
    echo -e "${YELLOW}Keep Results:${NC}   ACTIVE"
    echo -e "${YELLOW}Workspace Dir:${NC}  ${TEST_WORKSPACE_DIR}"

    rm -rf "${TEST_WORKSPACE_DIR}"
    mkdir -p "${TEST_WORKSPACE_DIR}"
fi

echo -e "${CYAN}----------------------------------------------------------------------${NC}\n"

# Check if python3 is available, fallback to python
PYTHON_CMD="python3"
if ! command -v $PYTHON_CMD &> /dev/null; then
    PYTHON_CMD="python"
    if ! command -v $PYTHON_CMD &> /dev/null; then
        echo -e "${RED}❌ ERROR: Python 3 could not be found. Please install Python 3.${NC}"
        exit 1
    fi
fi

# ==============================================================================
# Test Suites
# ==============================================================================
TEST_FILE_1="${SCRIPT_DIR}/files_exporter_test.py"
TEST_FILE_2="${SCRIPT_DIR}/files_exporter_ai_context_test.py"
TEST_FILE_3="${SCRIPT_DIR}/files_importer_test.py"
TEST_FILE_4="${SCRIPT_DIR}/removal_guardrail_python_test.py"
TEST_FILE_5="${SCRIPT_DIR}/removal_guardrail_ts_test.py"
TEST_FILE_6="${SCRIPT_DIR}/files_importer_roundtrip_test.py"
TEST_FILE_7="${SCRIPT_DIR}/ai_chat_references_ts_test.py"

for tf in "$TEST_FILE_1" "$TEST_FILE_2" "$TEST_FILE_3" "$TEST_FILE_4" "$TEST_FILE_5" "$TEST_FILE_6" "$TEST_FILE_7"; do
    if [[ ! -f "$tf" ]]; then
        echo -e "${RED}❌ ERROR: Cannot find test file at ${tf}${NC}"
        exit 1
    fi
done

STAT_FILES=()
STAT_OK=()
STAT_KO=()
STAT_TOTAL=()
YAML_TMP="$(mktemp)"

colorize_results() {
    local line
    while IFS= read -r line || [[ -n "$line" ]]; do
        case "$line" in
            ok)
                printf "${GREEN}✅ ok${NC}\n" ;;
            ERROR|FAIL)
                printf "${RED}❌ %s${NC}\n" "$line" ;;
            *" ... ok")
                printf "%s ... ${GREEN}✅ ok${NC}\n" "${line% ... ok}" ;;
            *" ... ERROR")
                printf "%s ... ${RED}❌ ERROR${NC}\n" "${line% ... ERROR}" ;;
            *" ... FAIL")
                printf "%s ... ${RED}❌ FAIL${NC}\n" "${line% ... FAIL}" ;;
            *)
                printf '%s\n' "$line" ;;
        esac
    done
}

run_suite() {
    local label="$1"
    local test_file="$2"
    local out_file
    out_file="$(mktemp)"

    echo -e "Executing ${label}: ${GREEN}${PYTHON_CMD} $(basename "${test_file}") ${FORWARD_ARGS[*]}${NC}\n"
    set +e
    $PYTHON_CMD "${test_file}" "${FORWARD_ARGS[@]}" 2>&1 | tee "${out_file}" | colorize_results
    local status=${PIPESTATUS[0]}
    set -e

    local total ko summary names fail_names test_name result
    total=$(sed -n 's/^Ran \([0-9][0-9]*\) test.* in .*/\1/p' "${out_file}" | tail -n 1)
    summary=$(grep -E '^FAILED \(' "${out_file}" | tail -n 1)
    names=$(sed -n 's/^\(test_[A-Za-z0-9_]*\) (.*/\1/p' "${out_file}")
    fail_names=$(sed -En 's/^(ERROR|FAIL): (test_[A-Za-z0-9_]*) \(.*/\1 \2/p' "${out_file}")
    ko=0
    if [[ -n "$summary" ]]; then
        ko=$(echo "$summary" | grep -oE '[0-9]+' | awk '{s+=$1} END{print s+0}')
    fi
    if [[ -z "$total" ]]; then
        total=0
    fi
    if [[ $status -ne 0 && $ko -eq 0 ]]; then
        ko=1
    fi

    {
        echo "  - file: $(basename "${test_file}")"
        echo "    total: ${total}"
        echo "    ok: $((total - ko))"
        echo "    ko: ${ko}"
        echo "    tests:"
        while IFS= read -r test_name; do
            [[ -z "${test_name}" ]] && continue
            result="✅"
            if grep -q "^ERROR ${test_name}$" <<< "${fail_names}"; then result="❌"; fi
            if grep -q "^FAIL ${test_name}$" <<< "${fail_names}"; then result="❌"; fi
            echo "      - name: ${test_name}"
            echo "        result: \"${result}\""
        done <<< "${names}"
    } >> "${YAML_TMP}"

    rm -f "${out_file}"

    STAT_FILES+=("$(basename "${test_file}")")
    STAT_OK+=("$((total - ko))")
    STAT_KO+=("${ko}")
    STAT_TOTAL+=("${total}")

    if [[ $ko -eq 0 ]]; then
        echo -e "\n${GREEN}✔ ${label} Passed${NC}\n"
    else
        echo -e "\n${RED}✖ ${label} Failed (${ko} KO)${NC}\n"
    fi
}

run_suite "Suite 1" "${TEST_FILE_1}"
run_suite "Suite 2 (AI Context & Transforms)" "${TEST_FILE_2}"
run_suite "Suite 3 (Files Importer)" "${TEST_FILE_3}"
run_suite "Suite 4 (Removal Guardrail - Python & Shell)" "${TEST_FILE_4}"
run_suite "Suite 5 (Removal Guardrail - TypeScript & Static Audit)" "${TEST_FILE_5}"
run_suite "Suite 6 (Importer Roundtrip & Compression)" "${TEST_FILE_6}"
run_suite "Suite 7 (AI Chat References, Ledger & Helium Config)" "${TEST_FILE_7}"

echo -e "Executing TypeScript specs:\n"
node --experimental-strip-types --test "src/**/*.spec.ts"

GRAND_KO=0
for ko in "${STAT_KO[@]}"; do
    GRAND_KO=$((GRAND_KO + ko))
done

echo -e "\n${CYAN}======================================================================${NC}"
if [[ $GRAND_KO -eq 0 ]]; then
    echo -e "${GREEN}✅ ALL TEST SUITES COMPLETED SUCCESSFULLY!${NC}"
else
    echo -e "${RED}❌ TEST SUITES FINISHED WITH FAILURES${NC}"
fi
if [[ $KEEP_RESULTS -eq 1 ]]; then
    echo -e "${YELLOW}📁 Test workspaces have been preserved in:${NC}"
    echo -e "${CYAN}   ${TEST_WORKSPACE_DIR}${NC}"
fi
echo -e "${CYAN}======================================================================${NC}"
echo -e "${CYAN}📊 TEST STATS BY FILE (OK / KO / Total)${NC}"
printf "%-45s %6s %6s %6s\n" "File" "OK" "KO" "Total"
GRAND_OK=0
GRAND_TOTAL=0
for i in "${!STAT_FILES[@]}"; do
    printf "%-45s %6s %6s %6s\n" "${STAT_FILES[$i]}" "${STAT_OK[$i]}" "${STAT_KO[$i]}" "${STAT_TOTAL[$i]}"
    GRAND_OK=$((GRAND_OK + STAT_OK[i]))
    GRAND_TOTAL=$((GRAND_TOTAL + STAT_TOTAL[i]))
done
printf "%-45s %6s %6s %6s\n" "TOTAL" "${GRAND_OK}" "${GRAND_KO}" "${GRAND_TOTAL}"
echo -e "${CYAN}======================================================================${NC}"

mkdir -p "${TEST_WORKSPACE_DIR}"
YAML_FILE="${TEST_WORKSPACE_DIR}/test-results.yaml"
{
    echo "generated_at: \"$(date '+%Y-%m-%dT%H:%M:%S%z')\""
    echo "overall:"
    echo "  total: ${GRAND_TOTAL}"
    echo "  ok: ${GRAND_OK}"
    echo "  ko: ${GRAND_KO}"
    echo "files:"
    cat "${YAML_TMP}"
} > "${YAML_FILE}"
rm -f "${YAML_TMP}"
echo -e "📝 Test results YAML: ${CYAN}${YAML_FILE}${NC}"

if [[ $GRAND_KO -eq 0 ]]; then
    exit 0
fi
exit 1