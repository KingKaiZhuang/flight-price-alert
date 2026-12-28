// 建立 WebGL 地球底圖，將地球材質和日夜光線繪製在同一個球面。

export type Vector = [number, number, number];

export type GlobeView = { east: Vector; north: Vector; forward: Vector };
export type GlobeViewport = { width: number; height: number; x: number; y: number; radius: number; scale: number };

const vertexSource = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

// 地球材質採等距圓柱投影。球緣平滑轉為透明，球體外圍透出頁面背景。
const fragmentSource = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D u_map;
uniform vec3 u_east;
uniform vec3 u_north;
uniform vec3 u_forward;
uniform vec2 u_center;
uniform float u_radius;
const float pi = 3.14159265;

void main() {
  vec2 p = (gl_FragCoord.xy - u_center) / u_radius;
  float r = length(p);
  float edge = 1.0 / max(u_radius, 1.0);
  float coverage = 1.0 - smoothstep(1.0 - edge, 1.0 + edge, r);
  if (coverage <= 0.0) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec3 normal = vec3(p / max(r, 1.0), sqrt(max(0.0, 1.0 - r * r)));
  vec3 place = u_east * normal.x + u_north * normal.y + u_forward * normal.z;
  vec2 uv = vec2(0.5 + atan(place.z, place.x) / (2.0 * pi), 0.5 - asin(clamp(place.y, -1.0, 1.0)) / pi);
  vec3 raw = texture2D(u_map, uv).rgb;
  float luma = dot(raw, vec3(0.24, 0.65, 0.11));
  float day = smoothstep(-0.32, 0.89, dot(normal, normalize(vec3(-0.64, 0.56, 0.64))));
  vec3 tinted = mix(raw, vec3(luma * 0.78, luma * 0.88, luma * 0.97), 0.38);
  vec3 waterLight = vec3(0.026, 0.044, 0.060) * (0.25 + 0.75 * day);
  vec3 color = tinted * (0.24 + 0.99 * day) + waterLight;
  float rim = pow(1.0 - normal.z, 4.6) * day;
  color += vec3(0.09, 0.13, 0.15) * rim;

  gl_FragColor = vec4(color, coverage);
}
`;

// 編譯著色器，失敗時釋放該著色器並回報原因。
function compile(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Cannot allocate globe shader.");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    throw new Error("Cannot compile globe shader.");
  }
  return shader;
}

export function createGlobeSurface(gl: WebGLRenderingContext, image: HTMLImageElement) {
  const program = gl.createProgram();
  const quad = gl.createBuffer();
  const texture = gl.createTexture();
  let vertex: WebGLShader | undefined;
  let fragment: WebGLShader | undefined;

  // 離開頁面或初始化失敗時，釋放材質、緩衝區與著色器。
  function destroy() {
    gl.deleteTexture(texture);
    gl.deleteBuffer(quad);
    gl.deleteProgram(program);
    if (vertex) gl.deleteShader(vertex);
    if (fragment) gl.deleteShader(fragment);
  }

  try {
    if (!program || !quad || !texture) throw new Error("Cannot allocate globe renderer.");
    vertex = compile(gl, gl.VERTEX_SHADER, vertexSource);
    fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("Cannot link globe renderer.");
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "a_position");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    if (gl.getError() !== gl.NO_ERROR) throw new Error("Cannot load globe texture.");
    gl.uniform1i(gl.getUniformLocation(program, "u_map"), 0);
    const east = gl.getUniformLocation(program, "u_east");
    const north = gl.getUniformLocation(program, "u_north");
    const forward = gl.getUniformLocation(program, "u_forward");
    const center = gl.getUniformLocation(program, "u_center");
    const radius = gl.getUniformLocation(program, "u_radius");

    return {
      // 把視角與畫布大小傳給著色器，並將畫布的上下座標方向換成 WebGL 慣用方向。
      draw(view: GlobeView, viewport: GlobeViewport) {
        const { width, height, x, y, scale } = viewport;
        gl.viewport(0, 0, width, height);
        gl.uniform3fv(east, view.east);
        gl.uniform3fv(north, view.north);
        gl.uniform3fv(forward, view.forward);
        gl.uniform2f(center, x * scale, height - y * scale);
        gl.uniform1f(radius, viewport.radius * scale);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      },
      destroy,
    };
  } catch (error) {
    destroy();
    throw error;
  }
}
