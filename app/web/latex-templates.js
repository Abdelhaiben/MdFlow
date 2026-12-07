import { createLatexTree } from "./latex-model.js";

export const latexTemplates = {
  article: { name: "Research article", title: "A measurement study", className: "article", section: "section" },
  report: { name: "Technical report", title: "Measurement methods", className: "report", section: "chapter" },
  thesis: { name: "Thesis", title: "Sources of measurement uncertainty", className: "report", section: "chapter" },
  book: { name: "Book", title: "Notes on measurement", className: "book", section: "chapter" },
};

function figure() {
  const drawing = "0.65 G 0.7 w 24 22 m 248 22 l 24 22 m 24 125 l S\n" +
    "0.08 0.26 0.44 RG 2 w 31 25 m 72 32 l 112 56 l 156 68 l 196 94 l 238 119 l S\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 272 140] /Resources << >> /Contents 4 0 R >>",
    "<< /Length " + drawing.length + " >>\nstream\n" + drawing + "endstream",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const offset = pdf.length;
    pdf += (i + 1) + " 0 obj\n" + object + "\nendobj\n";
    return offset.toString().padStart(10, "0") + " 00000 n\r\n";
  });
  const crossReference = pdf.length;
  return btoa(pdf + "xref\n0 5\n0000000000 65535 f\r\n" + offsets.join("") +
    "trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n" + crossReference + "\n%%EOF\n");
}

export function latexStarter(key) {
  const preset = latexTemplates[key];
  const abstract = key === "book" ? "\\chapter*{Preface}\nThese notes introduce repeatable measurements.\n" :
    "\\begin{abstract}\nA repeatable procedure for estimating measurement uncertainty.\n\\end{abstract}\n";
  const main = String.raw`\documentclass[11pt${key === "book" ? ",openany" : ""}]{${preset.className}}
\usepackage[margin=1.15in]{geometry}
\usepackage{lmodern}
\usepackage{amsmath,booktabs,graphicx}
% These packages are available through the Tectonic TeX support bundle.
\title{${preset.title}}
\author{Author name}
\date{\today}

\begin{document}
${key === "book" ? "\\frontmatter\n" : ""}\maketitle
${abstract}${key === "article" ? "" : "\\tableofcontents\n"}${key === "book" ? "\\mainmatter\n" : ""}\input{chapters/method}

\bibliographystyle{plain}
\bibliography{references}
\end{document}
`;
  const chapter = String.raw`${"\\" + preset.section}{Measurement method}
\label{sec:method}
Record each observation under the same conditions, with enough detail
for a reader to repeat the procedure independently \cite{wilson1927}.

${preset.section === "section" ? "\\subsection" : "\\section"}{Estimates}
The arithmetic mean and sample variance summarize the observations.
\begin{align}
  \bar{x} &= \frac{1}{n}\sum_{i=1}^{n} x_i, \label{eq:mean}\\
  s^2 &= \frac{1}{n-1}\sum_{i=1}^{n}(x_i-\bar{x})^2.
\end{align}
Table~\ref{tab:results} lists two observations used in Equation~\ref{eq:mean}.

\begin{table}[ht]
  \centering
  \caption{Example observations}
  \label{tab:results}
  \begin{tabular}{lr}
    \toprule
    Sample & Value \\
    \midrule
    A & 3.2 \\
    B & 3.5 \\
    \bottomrule
  \end{tabular}
\end{table}

\begin{figure}[ht]
  \centering
  \includegraphics[width=.66\linewidth]{figures/observations.pdf}
  \caption{Illustrative observations across six sampling intervals.}
  \label{fig:observations}
\end{figure}
`;
  return { name: "Untitled " + preset.name.toLowerCase(), latex: createLatexTree([
    { path: "main.tex", data: main }, { path: "chapters/method.tex", data: chapter },
    { path: "references.bib", data: String.raw`@article{wilson1927,
  author  = {Wilson, Edwin B.},
  title   = {Probable Inference, the Law of Succession, and Statistical Inference},
  journal = {Journal of the American Statistical Association},
  year    = {1927},
  volume  = {22},
  pages   = {209--212}
}
` },
    { path: "figures/observations.pdf", data: figure() },
  ], "main.tex") };
}
