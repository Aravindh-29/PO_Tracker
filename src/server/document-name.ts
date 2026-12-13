// Keep the saved extension consistent with the file signature, including on older downloads.
export function safeDocumentName(original: string, mediaType: string) {
  const extension = mediaType === "application/pdf" ? "pdf" : mediaType === "image/png" ? "png" : mediaType === "image/jpeg" ? "jpg" : "bin";
  const name = (original.split(/[\\/]/).pop() || "")
    .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[<>:"|?*]/g, "_").trim().replace(/[. ]+$/, "");
  const lastDot = name.lastIndexOf(".");
  const actual = lastDot > 0 ? name.slice(lastDot + 1) : "";
  const matches = actual.toLowerCase() === extension || (extension === "jpg" && actual.toLowerCase() === "jpeg");
  const suffix = "." + (matches ? actual : extension);
  let stem = (lastDot > 0 ? name.slice(0, lastDot) : name).replace(/^[. ]+|[. ]+$/g, "") || "PO document";
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem)) stem = "_" + stem;
  return Array.from(stem).slice(0, 200 - suffix.length).join("") + suffix;
}
