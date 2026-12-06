function positiveCount(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export function readDiagnostics(response) {
  let report = {};
  try { report = JSON.parse(response.headers.get("X-MdFlow-Diagnostics") || "{}") || {}; }
  catch { /* Older local servers only report equation counts. */ }
  return {
    equationFallback: positiveCount(report.equationFallback) || positiveCount(Number(response.headers.get("X-Equation-Warnings"))),
    missingImages: positiveCount(report.missingImages),
    trackedChanges: report.trackedChanges === true,
    comments: report.comments === true,
    wordScanIncomplete: report.wordScanIncomplete === true,
  };
}

export function equationMessage(count) {
  return count === 1 ? "1 equation could not be rendered and kept its TeX."
    : count > 1 ? count + " equations could not be rendered and kept their TeX." : "";
}

export function diagnosticMessages(report) {
  return [
    equationMessage(positiveCount(report.equationFallback)),
    report.missingImages === 1 ? "1 unavailable image was replaced by its description."
      : report.missingImages > 1 ? report.missingImages + " image placements were replaced by descriptions." : "",
    report.trackedChanges ? "Tracked revisions were accepted. Keep the original for revision history." : "",
    report.comments ? "Word comments are present in the original and may be omitted." : "",
    report.wordScanIncomplete ? "Some Word markup could not be checked." : "",
  ].filter(Boolean);
}
