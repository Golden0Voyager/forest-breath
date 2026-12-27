// 弯曲叶片局部网格：3 列 × 4 行，带 V 折与纵向拱起。
// x ∈ [-0.5,0.5]（宽）、y ∈ [-0.5,0.5]（长，叶基在 -0.5、叶尖在 +0.5）、z 为弯曲位移。

export function leafGeometryData(cols = 3, rows = 4) {
  const position = [];
  const normal = [];
  const uv = [];
  const index = [];

  const zAt = (x, y) => -0.1 * (1 - 4 * x * x) + 0.14 * (1 - 4 * y * y);

  for (let j = 0; j < rows; j++) {
    const y = -0.5 + j / (rows - 1);
    for (let i = 0; i < cols; i++) {
      const x = -0.5 + i / (cols - 1);
      position.push(x, y, zAt(x, y));
      uv.push(x + 0.5, y + 0.5);
      // 中心差分求偏导，法线指向 +z（叶面正面）
      const e = 1e-3;
      const dzdx = (zAt(x + e, y) - zAt(x - e, y)) / (2 * e);
      const dzdy = (zAt(x, y + e) - zAt(x, y - e)) / (2 * e);
      const nx = -dzdx;
      const ny = -dzdy;
      const nz = 1;
      const l = Math.hypot(nx, ny, nz) || 1;
      normal.push(nx / l, ny / l, nz / l);
    }
  }

  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      index.push(a, b, d, a, d, c);
    }
  }

  return {
    position: new Float32Array(position),
    normal: new Float32Array(normal),
    uv: new Float32Array(uv),
    index: new Uint16Array(index),
    count: cols * rows,
  };
}
