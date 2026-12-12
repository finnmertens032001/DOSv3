import { BISHOP, KING, KNIGHT, PAWN, QUEEN, ROOK } from './chessEngine';

/**
 * ============================================================================
 * 3D CHESS — PROCEDURAL LOW-POLY PIECE MODELS & 3D TITLE LETTERS
 * Builds 8-10 sided lathe pieces, extruded knight profile (~36-44 faces),
 * chessboard tiles & raised border, and chunky extruded 3D title letters.
 * Every triangle uses strict outward-facing CCW winding: (v1-v0)x(v2-v0).
 * ============================================================================
 */

export interface MeshData {
  verts: Float32Array; // x, y, z per vertex
  tris: Uint16Array;   // i0, i1, i2 indices
  triNormals: Float32Array; // precomputed unit face normal (nx, ny, nz) per triangle
  largeFaceFlags?: Uint8Array; // optional 1 = large face eligible for sparse 2x2 dither
}

class MeshBuilder {
  private verts: number[] = [];
  private tris: number[] = [];
  private largeFlags: number[] = [];

  public addVertex(x: number, y: number, z: number): number {
    const idx = this.verts.length / 3;
    this.verts.push(x, y, z);
    return idx;
  }

  public addTri(a: number, b: number, c: number, isLarge = false): void {
    this.tris.push(a, b, c);
    this.largeFlags.push(isLarge ? 1 : 0);
  }

  public addQuad(a: number, b: number, c: number, d: number, isLarge = false): void {
    this.addTri(a, b, c, isLarge);
    this.addTri(a, c, d, isLarge);
  }

  /**
   * Adds an axis-aligned box with strict outward CCW winding.
   */
  public addBox(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    isLarge = false
  ): void {
    const p001 = this.addVertex(x0, y0, z1);
    const p101 = this.addVertex(x1, y0, z1);
    const p111 = this.addVertex(x1, y1, z1);
    const p011 = this.addVertex(x0, y1, z1);

    const p000 = this.addVertex(x0, y0, z0);
    const p100 = this.addVertex(x1, y0, z0);
    const p110 = this.addVertex(x1, y1, z0);
    const p010 = this.addVertex(x0, y1, z0);

    // +Z front
    this.addQuad(p001, p101, p111, p011, isLarge);
    // -Z back
    this.addQuad(p100, p000, p010, p110, isLarge);
    // +X right
    this.addQuad(p101, p100, p110, p111, isLarge);
    // -X left
    this.addQuad(p000, p001, p011, p010, isLarge);
    // +Y top
    this.addQuad(p011, p111, p110, p010, isLarge);
    // -Y bottom
    this.addQuad(p000, p100, p101, p001, isLarge);
  }

  /**
   * Builds a faceted lathe mesh from [radius, y] profile points (bottom to top).
   * Using 8 or 9 sides keeps facets crisp and unmistakably early-90s VGA.
   */
  public addLathe(
    profile: ReadonlyArray<readonly [number, number]>,
    sides: number,
    closeBottom = true,
    closeTop = true,
    angleOffset = 0
  ): void {
    const rings: number[][] = [];
    for (let p = 0; p < profile.length; p++) {
      const [rad, y] = profile[p];
      const ring: number[] = [];
      for (let s = 0; s < sides; s++) {
        const a = angleOffset + (s / sides) * Math.PI * 2;
        ring.push(this.addVertex(Math.cos(a) * rad, y, Math.sin(a) * rad));
      }
      rings.push(ring);
    }

    for (let p = 0; p < rings.length - 1; p++) {
      const r0 = rings[p];
      const r1 = rings[p + 1];
      for (let s = 0; s < sides; s++) {
        const ns = (s + 1) % sides;
        // Outward normal verified: (r1[s]-r0[s]) x (r0[ns]-r0[s]) points radially outward
        this.addQuad(r0[s], r1[s], r1[ns], r0[ns]);
      }
    }

    if (closeBottom && profile[0][0] > 0.001) {
      const bc = this.addVertex(0, profile[0][1], 0);
      const r0 = rings[0];
      for (let s = 0; s < sides; s++) {
        const ns = (s + 1) % sides;
        this.addTri(bc, r0[s], r0[ns]);
      }
    }

    if (closeTop && profile[profile.length - 1][0] > 0.001) {
      const topY = profile[profile.length - 1][1];
      const tc = this.addVertex(0, topY, 0);
      const rTop = rings[rings.length - 1];
      for (let s = 0; s < sides; s++) {
        const ns = (s + 1) % sides;
        this.addTri(tc, rTop[ns], rTop[s]);
      }
    }
  }

  /**
   * Adds a 4-sided pyramid spike centered at (cx, baseY, cz) pointing up to (tx, topY, tz).
   */
  public addSpike(
    cx: number,
    baseY: number,
    cz: number,
    baseRad: number,
    tx: number,
    topY: number,
    tz: number
  ): void {
    const p0 = this.addVertex(cx + baseRad, baseY, cz);
    const p1 = this.addVertex(cx, baseY, cz + baseRad);
    const p2 = this.addVertex(cx - baseRad, baseY, cz);
    const p3 = this.addVertex(cx, baseY, cz - baseRad);
    const tip = this.addVertex(tx, topY, tz);

    this.addTri(p0, tip, p1);
    this.addTri(p1, tip, p2);
    this.addTri(p2, tip, p3);
    this.addTri(p3, tip, p0);
    this.addQuad(p0, p1, p2, p3);
  }

  /**
   * Extrudes a 2D polygon in the (Z, Y) plane along X from -halfW to +halfW.
   * Profile points must be ordered CCW when viewed from +X (where Z goes right, Y goes up -> wait:
   * viewed from +X looking toward origin, right is -Z, up is +Y. So to verify outward normals,
   * we compute the 2D signed area in (Z, Y) and auto-orient consistently!).
   */
  public addExtrudedZY(
    polyZY: ReadonlyArray<readonly [number, number]>,
    halfW: number
  ): void {
    const n = polyZY.length;
    // Signed area in (Z, Y)
    let area2 = 0;
    for (let i = 0; i < n; i++) {
      const [z0, y0] = polyZY[i];
      const [z1, y1] = polyZY[(i + 1) % n];
      area2 += z0 * y1 - z1 * y0;
    }
    // Orient so area2 > 0 in (Z, Y): then (p1 - p0) x (p2 - p0) in (X,Y,Z) for x=+halfW:
    // v=(0, dy, dz) -> (0,y1-y0,z1-z0) x (0,y2-y0,z2-z0) = ((y1-y0)*(z2-z0)-(z1-z0)*(y2-y0), 0, 0)
    // Wait: z*y' - z'*y > 0 means +X cross product for (z, y) needs careful sign:
    // Let p0=(x, 0, 0), p1=(x, 0, 1), p2=(x, 1, 0): area in (Z,Y) = (1*1 - 0*0) > 0.
    // 3D cross (p1-p0)x(p2-p0) = (0,0,1) x (0,1,0) = (-1, 0, 0)!!
    // So when area2(Z, Y) > 0, CCW triangles in (Z,Y) point toward -X, and CW triangles point toward +X!
    const pts = area2 > 0 ? [...polyZY].reverse() : [...polyZY];
    // Now area2(Z, Y) < 0, so (p0, p1, p2) points toward +X!

    const rightVerts: number[] = [];
    const leftVerts: number[] = [];
    for (let i = 0; i < n; i++) {
      const [z, y] = pts[i];
      rightVerts.push(this.addVertex(+halfW, y, z));
      leftVerts.push(this.addVertex(-halfW, y, z));
    }

    // Ear-clipping triangulation for concave 2D silhouette (works for horse head!)
    const capIndices = triangulateSimplePolygonZY(pts);
    for (let i = 0; i < capIndices.length; i += 3) {
      const a = capIndices[i];
      const b = capIndices[i + 1];
      const c = capIndices[i + 2];
      // +X cap
      this.addTri(rightVerts[a], rightVerts[b], rightVerts[c]);
      // -X cap (reversed)
      this.addTri(leftVerts[a], leftVerts[c], leftVerts[b]);
    }

    // Side quads connecting left (-halfW) and right (+halfW)
    for (let i = 0; i < n; i++) {
      const ni = (i + 1) % n;
      // Verify normal: e_z_y = pts[ni]-pts[i] = (0, dy, dz). With (R[i], R[ni], L[ni], L[i]):
      // (R[ni]-R[i]) x (L[ni]-R[i]) = (0, dy, dz) x (-2*halfW, 0, 0) = (0, -2w*dz, +2w*dy)
      // Wait: for top edge going from Z=0 to Z=+1 (dz=+1, dy=0), outward normal must be +Y!
      // (-2w*dz) would be -Y! So use (R[i], L[i], L[ni], R[ni]) for +Y outward normal!
      this.addQuad(rightVerts[i], leftVerts[i], leftVerts[ni], rightVerts[ni]);
    }
  }

  public build(): MeshData {
    const verts = new Float32Array(this.verts);
    const tris = new Uint16Array(this.tris);
    const triCount = tris.length / 3;
    const triNormals = new Float32Array(triCount * 3);

    for (let t = 0; t < triCount; t++) {
      const i0 = tris[t * 3] * 3;
      const i1 = tris[t * 3 + 1] * 3;
      const i2 = tris[t * 3 + 2] * 3;

      const ax = verts[i1] - verts[i0];
      const ay = verts[i1 + 1] - verts[i0 + 1];
      const az = verts[i1 + 2] - verts[i0 + 2];

      const bx = verts[i2] - verts[i0];
      const by = verts[i2 + 1] - verts[i0 + 1];
      const bz = verts[i2 + 2] - verts[i0 + 2];

      let nx = ay * bz - az * by;
      let ny = az * bx - ax * bz;
      let nz = ax * by - ay * bx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      triNormals[t * 3] = nx;
      triNormals[t * 3 + 1] = ny;
      triNormals[t * 3 + 2] = nz;
    }

    return {
      verts,
      tris,
      triNormals,
      largeFaceFlags: new Uint8Array(this.largeFlags),
    };
  }
}

function triangulateSimplePolygonZY(pts: ReadonlyArray<readonly [number, number]>): number[] {
  const n = pts.length;
  const idxList = Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  // pts is oriented with negative area in (Z, Y)
  const crossZY = (a: number, b: number, c: number): number => {
    const [az, ay] = pts[a];
    const [bz, by] = pts[b];
    const [cz, cy] = pts[c];
    return (bz - az) * (cy - ay) - (by - ay) * (cz - az);
  };
  const pointInTri = (p: number, a: number, b: number, c: number): boolean => {
    const c1 = crossZY(a, b, p);
    const c2 = crossZY(b, c, p);
    const c3 = crossZY(c, a, p);
    return c1 <= 0 && c2 <= 0 && c3 <= 0;
  };

  let guard = 0;
  while (idxList.length > 3 && guard++ < 200) {
    let clipped = false;
    for (let i = 0; i < idxList.length; i++) {
      const prev = idxList[(i - 1 + idxList.length) % idxList.length];
      const curr = idxList[i];
      const next = idxList[(i + 1) % idxList.length];
      if (crossZY(prev, curr, next) >= -1e-6) continue; // reflex vertex
      let containsOther = false;
      for (let j = 0; j < idxList.length; j++) {
        const test = idxList[j];
        if (test === prev || test === curr || test === next) continue;
        if (pointInTri(test, prev, curr, next)) {
          containsOther = true;
          break;
        }
      }
      if (!containsOther) {
        out.push(prev, curr, next);
        idxList.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) break;
  }
  if (idxList.length === 3) {
    out.push(idxList[0], idxList[1], idxList[2]);
  }
  return out;
}

// ============================================================================
// PIECE MESH BUILDERS (8-10 SIDED LATHE + EXTRUDED KNIGHT)
// ============================================================================

function buildPawnMesh(): MeshData {
  const b = new MeshBuilder();
  b.addLathe(
    [
      [0.31, 0.0],
      [0.31, 0.08],
      [0.24, 0.14],
      [0.14, 0.22],
      [0.10, 0.44],
      [0.18, 0.49],
      [0.13, 0.54],
      [0.20, 0.64],
      [0.21, 0.74],
      [0.14, 0.84],
      [0.04, 0.87],
    ],
    8
  );
  return b.build();
}

function buildRookMesh(): MeshData {
  const b = new MeshBuilder();
  // Tower shaft + top parapet rim (8 sides)
  b.addLathe(
    [
      [0.34, 0.0],
      [0.34, 0.09],
      [0.27, 0.16],
      [0.22, 0.24],
      [0.20, 0.68],
      [0.27, 0.76],
      [0.27, 0.88],
    ],
    8,
    true,
    true,
    Math.PI / 8
  );
  // 4 chunky battlements on top
  const bw = 0.09;
  const bh = 0.15;
  const r = 0.18;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const cx = Math.cos(a) * r;
    const cz = Math.sin(a) * r;
    b.addBox(cx - bw, 0.87, cz - bw, cx + bw, 0.87 + bh, cz + bw);
  }
  return b.build();
}

function buildBishopMesh(): MeshData {
  const b = new MeshBuilder();
  // Base + slender shaft + lower miter
  b.addLathe(
    [
      [0.33, 0.0],
      [0.33, 0.09],
      [0.25, 0.15],
      [0.14, 0.25],
      [0.11, 0.56],
      [0.20, 0.62],
      [0.15, 0.67],
      [0.22, 0.78],
      [0.21, 0.90],
    ],
    8
  );
  // Split miter crown (two asymmetric halves creating a clearly visible diagonal notch)
  b.addBox(-0.14, 0.89, -0.15, 0.14, 1.07, -0.02);
  b.addBox(-0.13, 0.89, 0.03, 0.13, 1.01, 0.15);
  // Small finial ball on top
  b.addBox(-0.05, 1.06, -0.10, 0.05, 1.15, -0.01);
  return b.build();
}

function buildQueenMesh(): MeshData {
  const b = new MeshBuilder();
  b.addLathe(
    [
      [0.36, 0.0],
      [0.36, 0.10],
      [0.28, 0.18],
      [0.16, 0.30],
      [0.12, 0.68],
      [0.22, 0.75],
      [0.17, 0.82],
      [0.25, 1.02],
    ],
    8
  );
  // 6 crown spikes around rim + center orb finial
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const cx = Math.cos(a) * 0.19;
    const cz = Math.sin(a) * 0.19;
    b.addSpike(cx, 1.01, cz, 0.06, cx * 1.15, 1.24, cz * 1.15);
  }
  b.addBox(-0.06, 1.01, -0.06, 0.06, 1.18, 0.06);
  b.addBox(-0.04, 1.18, -0.04, 0.04, 1.27, 0.04);
  return b.build();
}

function buildKingMesh(): MeshData {
  const b = new MeshBuilder();
  b.addLathe(
    [
      [0.37, 0.0],
      [0.37, 0.10],
      [0.29, 0.19],
      [0.17, 0.32],
      [0.13, 0.74],
      [0.23, 0.82],
      [0.18, 0.89],
      [0.25, 1.07],
      [0.17, 1.14],
    ],
    9
  );
  // Classic cross on top built from two intersecting boxes
  b.addBox(-0.05, 1.13, -0.05, 0.05, 1.44, 0.05);
  b.addBox(-0.14, 1.24, -0.04, 0.14, 1.33, 0.04);
  return b.build();
}

function buildKnightMesh(): MeshData {
  const b = new MeshBuilder();
  // 8-sided plinth base
  b.addLathe(
    [
      [0.34, 0.0],
      [0.34, 0.09],
      [0.27, 0.16],
    ],
    8
  );
  // Hand-built extruded profile facing -Z (horse chest at -Z, mane/back at +Z)
  // Ordered cleanly along silhouette in (Z, Y)
  const profile: ReadonlyArray<readonly [number, number]> = [
    [-0.18, 0.15], // front base
    [-0.22, 0.36], // chest curve
    [-0.13, 0.62], // throat
    [-0.29, 0.65], // lower jaw / muzzle tip
    [-0.31, 0.76], // nose front
    [-0.12, 0.91], // forehead
    [-0.08, 1.07], // ear tip
    [0.03, 0.96],  // crown behind ear
    [0.18, 0.84],  // upper mane
    [0.25, 0.56],  // mid back mane
    [0.22, 0.24],  // rear haunch
    [0.19, 0.15],  // rear base
  ];
  b.addExtrudedZY(profile, 0.14);
  // Small pointed ear pair + brow crest for extra silhouette clarity (~40+ faces total)
  b.addBox(-0.11, 0.94, -0.07, -0.04, 1.09, 0.01);
  b.addBox(0.04, 0.94, -0.07, 0.11, 1.09, 0.01);
  return b.build();
}

// ============================================================================
// BOARD TILE & BORDER GEOMETRY
// ============================================================================

export function buildSquareTileMesh(inset = 0.0): MeshData {
  const b = new MeshBuilder();
  const h = 0.5 - inset;
  const p0 = b.addVertex(-h, 0, +h);
  const p1 = b.addVertex(+h, 0, +h);
  const p2 = b.addVertex(+h, 0, -h);
  const p3 = b.addVertex(-h, 0, -h);
  b.addQuad(p0, p1, p2, p3, true);
  return b.build();
}

export function buildBoardFrameMesh(): MeshData {
  const b = new MeshBuilder();
  // Thin raised border rails around the 8x8 board (-4..+4) plus underside slab
  const outer = 4.38;
  const inner = 4.0;
  const topY = 0.10;
  const botY = -0.34;
  // North rail (-Z)
  b.addBox(-outer, botY, -outer, outer, topY, -inner, true);
  // South rail (+Z)
  b.addBox(-outer, botY, inner, outer, topY, outer, true);
  // West rail (-X)
  b.addBox(-outer, botY, -inner, -inner, topY, inner, true);
  // East rail (+X)
  b.addBox(inner, botY, -inner, outer, topY, inner, true);
  // Underside bottom cap at botY (downward-facing -Y only so it can never z-fight through y=0 tiles)
  const u0 = b.addVertex(-inner, botY, -inner);
  const u1 = b.addVertex(inner, botY, -inner);
  const u2 = b.addVertex(inner, botY, inner);
  const u3 = b.addVertex(-inner, botY, inner);
  b.addQuad(u0, u1, u2, u3, true);
  return b.build();
}

// ============================================================================
// CHUNKY EXTRUDED 3D TITLE LETTERS ("3D CHESS")
// ============================================================================

const TITLE_GLYPHS: Record<string, string[]> = {
  '3': ['1111', '0001', '0111', '0001', '1111'],
  'D': ['1110', '1001', '1001', '1001', '1110'],
  'C': ['1111', '1000', '1000', '1000', '1111'],
  'H': ['1001', '1001', '1111', '1001', '1001'],
  'E': ['1111', '1000', '1110', '1000', '1111'],
  'S': ['1111', '1000', '1111', '0001', '1111'],
};

export function buildTitleLogoMesh(): MeshData {
  const b = new MeshBuilder();
  const text = '3D CHESS';
  const cell = 0.24;
  const depth = 0.42;
  const charAdvance = 5 * cell;
  const spaceAdvance = 3 * cell;

  // Compute total width so logo is centered around X=0
  let totalW = 0;
  for (let i = 0; i < text.length; i++) {
    totalW += text[i] === ' ' ? spaceAdvance : charAdvance;
  }
  totalW -= cell; // trim trailing gap

  let cursorX = -totalW * 0.5;
  const baseY = -2.5 * cell;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ' ') {
      cursorX += spaceAdvance;
      continue;
    }
    const rows = TITLE_GLYPHS[ch];
    if (rows) {
      for (let r = 0; r < rows.length; r++) {
        const y1 = baseY + (5 - r) * cell;
        const y0 = y1 - cell;
        const row = rows[r];
        // Merge horizontal adjacent '1' runs into single boxes to keep triangle count lean
        let c = 0;
        while (c < 4) {
          if (row[c] === '1') {
            let end = c + 1;
            while (end < 4 && row[end] === '1') end++;
            const x0 = cursorX + c * cell;
            const x1 = cursorX + end * cell;
            b.addBox(x0, y0, -depth * 0.5, x1, y1, depth * 0.5, true);
            c = end;
          } else {
            c++;
          }
        }
      }
    }
    cursorX += charAdvance;
  }
  return b.build();
}

export interface ChessModelSet {
  pieces: Record<number, MeshData>;
  boardTile: MeshData;
  boardFrame: MeshData;
  titleLogo: MeshData;
}

let cachedModels: ChessModelSet | null = null;

export function getChessModels(): ChessModelSet {
  if (cachedModels) return cachedModels;
  cachedModels = {
    pieces: {
      [PAWN]: buildPawnMesh(),
      [KNIGHT]: buildKnightMesh(),
      [BISHOP]: buildBishopMesh(),
      [ROOK]: buildRookMesh(),
      [QUEEN]: buildQueenMesh(),
      [KING]: buildKingMesh(),
    },
    boardTile: buildSquareTileMesh(0.0),
    boardFrame: buildBoardFrameMesh(),
    titleLogo: buildTitleLogoMesh(),
  };
  return cachedModels;
}
