export const formatSize = (size: number) =>
  size >= 1048576
    ? (size / 1048576).toFixed(1) + " MB"
    : Math.ceil(size / 1024) + " KB";
