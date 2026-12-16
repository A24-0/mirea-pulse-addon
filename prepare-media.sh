if [[ "$(uname)" == Darwin ]] && command -v swiftc >/dev/null; then
 if [[ ! -x .runtime/read-pdf || backend/read-pdf.swift -nt .runtime/read-pdf ]]; then
  swiftc backend/read-pdf.swift -o .runtime/read-pdf
 fi
 export PULSE_PDF_READER="$PWD/.runtime/read-pdf"
fi
