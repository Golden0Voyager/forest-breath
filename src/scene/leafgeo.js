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

/** 簇卡 V 折局部网格：3 列（x=-0.5,0,0.5）× 2 行（y=-0.5,0.5），中脊略凸、左右两面向外微倾。 */
export function clusterCardGeometry() {
  const xs = [-0.5, 0, 0.5];
  const ys = [-0.5, 0.5];
  const position = [];
  const normal = [];
  const uv = [];
  const index = [];
  for (let r = 0; r < 2; r++) {
    const y = ys[r];
    for (let c = 0; c < 3; c++) {
      const x = xs[c];
      const z = 0.12 * (1 - 2 * Math.abs(x));
      // z(x) 左右两段斜率分别为 +0.24 与 -0.24；中脊取朝上法线 (0,0,1)
      const dzdx = x < 0 ? 0.24 : x > 0 ? -0.24 : 0;
      const nx = -dzdx;
      const l = Math.hypot(nx, 1);
      position.push(x, y, z);
      normal.push(nx / l, 0, 1 / l);
      uv.push(x + 0.5, y + 0.5);
    }
  }
  for (let c = 0; c < 2; c++) {
    const a = c;
    const b = a + 1;
    const d = a + 4;
    const e = a + 3;
    // (a, b, d) 与 (a, d, e)：b 沿 +x，e 沿 +y，(+x)×(+y)=+z 朝前
    index.push(a, b, d, a, d, e);
  }
  return {
    position: new Float32Array(position),
    normal: new Float32Array(normal),
    uv: new Float32Array(uv),
    index: new Uint16Array(index),
    count: 6,
  };
}
