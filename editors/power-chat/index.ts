// ph build gives this entry a stable name. An open page can still load
// its own release's chunks when backgrounds are first used after an update.
export const video = () => import("./lib/background-video.js");
export const pictures = () => import("./lib/background-pictures.js");
