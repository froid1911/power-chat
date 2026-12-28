/**
 * What finds the person in a picture: MediaPipe's selfie segmenter, 250 KB,
 * by Google under the Apache License 2.0. It looks at 256 by 256 points, in
 * upright and in wide pictures. `ph-cli build` puts it beside this code.
 */
export const model = new URL("./selfie_segmenter.tflite", import.meta.url);
