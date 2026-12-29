/**
 * Draws a camera picture with what is behind the person blurred or replaced,
 * on the graphics card. The person's mask comes in small (256 points a side)
 * and unsteady; here it is steadied over time, fitted to the edges of the
 * picture itself, and only the background's colours are blurred, so the person
 * neither glows into the blur nor gets a rim of sharp background.
 *
 * Nothing here knows Power Chat: the Calendar uses the same file.
 */

export type Blur = "light" | "strong";

/** How wide a blur spreads, as a share of the picture's height. */
const SPREAD: Record<Blur, number> = { light: 0.011, strong: 0.045 };
/** The mask values that become fully background and fully person. */
const EDGE = { blur: [0.3, 0.72], picture: [0.42, 0.8] } as const;
/** The most samples to one side of a blur, in points of its small picture. */
const REACH = 12;
const TAPS = 1 + REACH / 2;

/** The sizes of the working pictures for a canvas, and the blur in points. */
export function sizes(width: number, height: number, blur?: Blur) {
  const part = (side: number, by: number) => Math.max(1, Math.ceil(side / by));
  const spread = blur ? SPREAD[blur] * height : 0;
  // A wide blur is made on a smaller picture: it costs less and looks the same.
  let by = 4;
  while (spread / by > REACH / 3 + 0.5) by *= 2;
  return {
    small: [part(width, 4), part(height, 4)] as const,
    alpha: [part(width, 2), part(height, 2)] as const,
    blurred: [part(width, by), part(height, by)] as const,
    sigma: Math.max(1.5, spread / by),
  };
}

/**
 * A bell curve out to three sigma, for one side. Two neighbouring points share
 * one sample between them, which the graphics card weighs by itself.
 */
export function kernel(sigma: number) {
  const reach = Math.min(REACH, Math.ceil(3 * sigma));
  const bell = (x: number) => Math.exp(-(x * x) / (2 * sigma * sigma));
  const weights = new Float32Array(TAPS);
  const offsets = new Float32Array(TAPS);
  weights[0] = bell(0);
  let total = weights[0];
  for (let x = 1, tap = 1; x <= reach; x += 2, tap++) {
    const near = bell(x);
    const far = x < reach ? bell(x + 1) : 0;
    weights[tap] = near + far;
    offsets[tap] = (x * near + (x + 1) * far) / (near + far);
    total += 2 * (near + far);
  }
  return { weights: weights.map((weight) => weight / total), offsets };
}

/** The part of a picture that fills a canvas of another shape, as a scale. */
export function cover(
  canvas: readonly [number, number],
  picture: readonly [number, number],
): [number, number] {
  const ratio = (canvas[0] * picture[1]) / (canvas[1] * picture[0]);
  return [Math.min(1, ratio), Math.min(1, 1 / ratio)];
}

const head = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
`;

// One triangle over the whole picture: no buffers, so none of the segmenter's
// are touched. Row 0 of every working picture is the top of the camera's.
const VERTEX = `#version 300 es
out vec2 uv;
void main() {
  uv = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`;

/** A quarter of the size: each point is the mean of all the points it covers. */
const SMALL = `${head}
uniform sampler2D source;
uniform vec2 quarter;
void main() {
  color = 0.25 * (
    texture(source, uv + quarter * vec2(-1.0, -1.0)) +
    texture(source, uv + quarter * vec2(1.0, -1.0)) +
    texture(source, uv + quarter * vec2(-1.0, 1.0)) +
    texture(source, uv + quarter));
}`;

/**
 * The new mask, steadied by the one before: where neither the picture nor the
 * mask changed much, most of the old one stays, which stops an edge that
 * shivers. Where something moved, the new one counts at once, so the mask
 * doesn't drag behind a hand.
 */
const STEADY = `${head}
uniform sampler2D found;
uniform sampler2D before;
uniform sampler2D small;
uniform sampler2D smallBefore;
uniform float first;
void main() {
  // The segmenter's picture can't be sampled smoothly on every device.
  float now = texelFetch(found, ivec2(gl_FragCoord.xy), 0).r;
  float was = texture(before, uv).r;
  vec3 change = abs(texture(small, uv).rgb - texture(smallBefore, uv).rgb);
  float moved = max(change.r, max(change.g, change.b));
  float trust = max(smoothstep(0.012, 0.05, moved), smoothstep(0.08, 0.3, abs(now - was)));
  color = vec4(mix(was, now, max(first, mix(0.3, 1.0, trust))));
}`;

/**
 * The mask at half the picture's size, fitted to the picture: each point takes
 * the mask from the points around it that have its colour. An edge of the mask
 * that lies a few points beside the person's moves onto it.
 */
const FIT = `${head}
uniform sampler2D mask;
uniform sampler2D small;
uniform sampler2D frame;
void main() {
  vec3 here = texture(frame, uv).rgb;
  vec2 stride = 1.0 / vec2(textureSize(small, 0));
  float own = texture(mask, uv).r;
  float sum = 0.05 * own;
  float total = 0.05;
  for (int y = -2; y <= 2; y++) {
    for (int x = -2; x <= 2; x++) {
      // A diamond of thirteen: the corners cost half the time and add little.
      if (abs(x) + abs(y) > 2) continue;
      vec2 at = uv + vec2(x, y) * stride;
      float there = texture(mask, at).r;
      vec3 apart = here - texture(small, at).rgb;
      // What the mask is sure of counts, and what has this point's colour.
      float sure = mix(0.15, 1.0, smoothstep(0.2, 0.9, abs(2.0 * there - 1.0)));
      float weight = sure * exp(-dot(apart, apart) * 60.0 - float(x * x + y * y) * 0.3);
      sum += weight * there;
      total += weight;
    }
  }
  color = vec4(sum / total);
}`;

/**
 * What goes into the blur: each colour times how much it is background, and
 * that weight beside it. Blurred and divided again, this is the background
 * alone. In linear light, as a lens does it, when the card can keep it.
 */
const BEHIND = `${head}
uniform sampler2D small;
uniform sampler2D alpha;
uniform vec2 quarter;
uniform float linear;
vec4 weighed(vec2 at) {
  float back = 1.0 - smoothstep(0.04, 0.45, texture(alpha, at).r);
  // Never nothing: far inside the person there is no background to take.
  float weight = max(back * back, 0.02);
  vec3 seen = texture(small, at).rgb;
  return vec4(mix(seen, seen * seen, linear) * weight, weight);
}
void main() {
  color = 0.25 * (
    weighed(uv + quarter * vec2(-1.0, -1.0)) +
    weighed(uv + quarter * vec2(1.0, -1.0)) +
    weighed(uv + quarter * vec2(-1.0, 1.0)) +
    weighed(uv + quarter));
}`;

const BELL = `${head}
uniform sampler2D source;
uniform vec2 along;
uniform float weights[${TAPS}];
uniform float offsets[${TAPS}];
void main() {
  vec4 sum = texture(source, uv) * weights[0];
  for (int tap = 1; tap < ${TAPS}; tap++) {
    vec2 away = along * offsets[tap];
    sum += (texture(source, uv + away) + texture(source, uv - away)) * weights[tap];
  }
  color = sum;
}`;

const JOIN = `${head}
uniform sampler2D frame;
uniform sampler2D alpha;
uniform sampler2D behind;
uniform vec2 edge;
uniform vec2 cover;
uniform float blurred;
uniform float linear;
void main() {
  vec2 at = vec2(uv.x, 1.0 - uv.y);
  float person = smoothstep(edge.x, edge.y, texture(alpha, at).r);
  vec4 back = texture(behind, mix((at - 0.5) * cover + 0.5, at, blurred));
  vec3 colour = mix(back.rgb, back.rgb / max(back.a, 0.001), blurred);
  colour = mix(colour, sqrt(colour), blurred * linear);
  color = vec4(mix(colour, texture(frame, at).rgb, person), 1.0);
}`;

type Size = readonly [number, number];
type Target = { texture: WebGLTexture; buffer: WebGLFramebuffer; size: Size };
type Value = number | readonly [number, number] | Float32Array | WebGLTexture;

export type View = ReturnType<typeof createView>;

export function createView(canvas: OffscreenCanvas) {
  const gl = canvas.getContext("webgl2", {
    antialias: false,
    premultipliedAlpha: true,
  });
  if (!gl) throw new Error("WebGL isn't available.");

  const shader = (type: number, source: string) => {
    const made = gl.createShader(type)!;
    gl.shaderSource(made, source);
    gl.compileShader(made);
    return made;
  };
  const vertex = shader(gl.VERTEX_SHADER, VERTEX);
  const programs: WebGLProgram[] = [];
  const program = (source: string) => {
    const made = gl.createProgram()!;
    const fragment = shader(gl.FRAGMENT_SHADER, source);
    gl.attachShader(made, vertex);
    gl.attachShader(made, fragment);
    gl.linkProgram(made);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(made, gl.LINK_STATUS) && !gl.isContextLost()) {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      throw new Error("The graphics card can't draw backgrounds.");
    }
    programs.push(made);
    return made;
  };
  const [small, steady, fit, behind, bell, join] = [
    SMALL,
    STEADY,
    FIT,
    BEHIND,
    BELL,
    JOIN,
  ].map(program);
  const corners = gl.createVertexArray();

  const textures: WebGLTexture[] = [];
  const buffers: WebGLFramebuffer[] = [];
  const texture = (mips = false) => {
    const made = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, made);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR,
    );
    textures.push(made);
    return made;
  };
  // Half floats keep the dark colours of linear light apart.
  const wide = !!(
    gl.getExtension("EXT_color_buffer_float") ??
    gl.getExtension("EXT_color_buffer_half_float")
  );
  const target = (): Target => {
    const made = { texture: texture(), buffer: gl.createFramebuffer()! };
    gl.bindFramebuffer(gl.FRAMEBUFFER, made.buffer);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      made.texture,
      0,
    );
    buffers.push(made.buffer);
    return { ...made, size: [0, 0] };
  };
  const fitTo = (to: Target, size: Size, float = false) => {
    if (to.size[0] === size[0] && to.size[1] === size[1]) return;
    to.size = size;
    gl.bindTexture(gl.TEXTURE_2D, to.texture);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      float ? gl.RGBA16F : gl.RGBA,
      size[0],
      size[1],
      0,
      gl.RGBA,
      float ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
      null,
    );
  };

  const places = new Map<WebGLProgram, Map<string, WebGLUniformLocation>>();
  const where = (using: WebGLProgram, name: string) => {
    let known = places.get(using);
    if (!known) places.set(using, (known = new Map()));
    let place = known.get(name);
    if (!place) known.set(name, (place = gl.getUniformLocation(using, name)!));
    return place;
  };
  /** Draws one step into a working picture, or onto the canvas. */
  const pass = (
    using: WebGLProgram,
    to: Target | null,
    values: Record<string, Value>,
  ) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.buffer ?? null);
    const [width, height] = to?.size ?? [canvas.width, canvas.height];
    gl.viewport(0, 0, width, height);
    gl.useProgram(using);
    let unit = 0;
    for (const [name, value] of Object.entries(values)) {
      const place = where(using, name);
      if (typeof value === "number") gl.uniform1f(place, value);
      else if (value instanceof Float32Array) gl.uniform1fv(place, value);
      else if (Array.isArray(value)) gl.uniform2f(place, value[0], value[1]);
      else {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, value as WebGLTexture);
        gl.uniform1i(place, unit++);
      }
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  /** The segmenter draws with this context too, and leaves its settings. */
  const mine = (draw: () => void) => {
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(corners);
    try {
      draw();
    } finally {
      gl.bindVertexArray(null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
  };

  const frame = texture();
  const picture = texture(true);
  // Two of each: this picture's and the one of the mask before.
  const smalls = [target(), target()];
  const masks = [target(), target()];
  const alpha = target();
  const blurs = [target(), target()];
  let current = 0;
  let kept = 0;
  let latest = 0;
  let hasMask = false;
  let blur: Blur | undefined;
  let pictureSize: Size | undefined;

  return {
    /** Takes the camera's picture. Before `mask` and `draw`. */
    load(image: VideoFrame) {
      mine(() => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, frame);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          image,
        );
        const size = sizes(canvas.width, canvas.height).small;
        if (smalls[0].size[0] !== size[0] || smalls[0].size[1] !== size[1])
          hasMask = false;
        for (const one of smalls) fitTo(one, size);
        current = 1 - kept;
        pass(small, smalls[current], {
          source: frame,
          quarter: [0.25 / size[0], 0.25 / size[1]],
        });
      });
    },

    /** Takes the segmenter's mask of the loaded picture: 1 is the person. */
    mask(found: WebGLTexture, width: number, height: number) {
      mine(() => {
        for (const one of masks) fitTo(one, [width, height]);
        pass(steady, masks[1 - latest], {
          found,
          before: masks[latest].texture,
          small: smalls[current].texture,
          smallBefore: smalls[kept].texture,
          first: hasMask ? 0 : 1,
        });
        latest = 1 - latest;
        kept = current;
        hasMask = true;
      });
    },

    /** Draws the loaded picture with its background onto the canvas. */
    draw() {
      if (!hasMask) throw new Error("Missing person mask.");
      mine(() => {
        const size = sizes(canvas.width, canvas.height, blur);
        fitTo(alpha, size.alpha);
        pass(fit, alpha, {
          mask: masks[latest].texture,
          small: smalls[current].texture,
          frame,
        });
        if (blur) {
          for (const one of blurs) fitTo(one, size.blurred, wide);
          const linear = wide ? 1 : 0;
          const [w, h] = size.blurred;
          pass(behind, blurs[0], {
            small: smalls[current].texture,
            alpha: alpha.texture,
            quarter: [0.25 / w, 0.25 / h],
            linear,
          });
          const { weights, offsets } = kernel(size.sigma);
          pass(bell, blurs[1], {
            source: blurs[0].texture,
            along: [1 / w, 0],
            weights,
            offsets,
          });
          pass(bell, blurs[0], {
            source: blurs[1].texture,
            along: [0, 1 / h],
            weights,
            offsets,
          });
        }
        pass(join, null, {
          frame,
          alpha: alpha.texture,
          behind: blur ? blurs[0].texture : picture,
          edge: blur ? EDGE.blur : EDGE.picture,
          cover:
            blur || !pictureSize
              ? [1, 1]
              : cover([canvas.width, canvas.height], pictureSize),
          blurred: blur ? 1 : 0,
          linear: wide ? 1 : 0,
        });
      });
    },

    blur(strength: Blur) {
      blur = strength;
    },

    picture(image: ImageBitmap) {
      gl.bindTexture(gl.TEXTURE_2D, picture);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        image,
      );
      gl.generateMipmap(gl.TEXTURE_2D);
      pictureSize = [image.width, image.height];
      blur = undefined;
    },

    lost: () => gl.isContextLost(),

    /** Only after the segmenter is closed: it draws with this context too. */
    destroy() {
      for (const one of programs) gl.deleteProgram(one);
      for (const one of textures) gl.deleteTexture(one);
      for (const one of buffers) gl.deleteFramebuffer(one);
      gl.deleteShader(vertex);
      gl.deleteVertexArray(corners);
      // Browsers allow only so many contexts, and drop the oldest beyond that.
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
