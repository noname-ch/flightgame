// The light baked into the A350's cabin (tools/build_a350_cabin.py runs it): how much of the daylight from the windows
// reaches each point and how closed in it is by what stands near it, worked out with rays and written into the corners'
// brightness. Triangles are cut smaller where the light changes across them, so shadows get their shape.
//   cc -O3 -march=native -o bake_light bake_light.c -lm -lpthread;  bake_light <in> <out>
// in:  u32 nDraw, u32 nBlock, u32 nProbe; draw: 3 corners x (pos 3f, normal 3f, uv 2f), u32 tag, f32 finest edge (m);
//      block: 3 corners x pos 3f (light can't pass); probe: pos 3f, normal 3f
// out: u32 n; n triangles: 3 corners x (pos 3f, normal 3f, uv 2f, light f), u32 tag; then nProbe x f32
#include <math.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
typedef struct { float x, y, z; } V;
static inline V sub(V a, V b) { return (V){a.x - b.x, a.y - b.y, a.z - b.z}; }
static inline V add(V a, V b) { return (V){a.x + b.x, a.y + b.y, a.z + b.z}; }
static inline V mul(V a, float k) { return (V){a.x * k, a.y * k, a.z * k}; }
static inline float dot(V a, V b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline V cross(V a, V b) { return (V){a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
static inline V norm(V a) { float l = sqrtf(dot(a, a)); return l > 1e-12f ? mul(a, 1 / l) : (V){0, 0, 1}; }
typedef struct { V p, n; float u, v; } C;
typedef struct { C c[3]; uint32_t tag; float fine; } T;
typedef struct { V a, e1, e2; } B;
typedef struct { float lo[3], hi[3]; int left, n; } Node; // (n > 0: a leaf from left)
static B *bl; static int nb; static Node *nd; static int nn = 1;
static float (*bb)[6]; static int *ix;
static int cmpAxis; 
static void build(int k, int s, int n) {
  Node *q = &nd[k];
  float clo[3] = {1e9, 1e9, 1e9}, chi[3] = {-1e9, -1e9, -1e9};
  for (int j = 0; j < 3; j++) { q->lo[j] = 1e9; q->hi[j] = -1e9; }
  for (int i = s; i < s + n; i++) for (int j = 0; j < 3; j++) {
    float *b = bb[ix[i]], c = (b[j] + b[j + 3]) / 2;
    if (b[j] < q->lo[j]) q->lo[j] = b[j]; if (b[j + 3] > q->hi[j]) q->hi[j] = b[j + 3];
    if (c < clo[j]) clo[j] = c; if (c > chi[j]) chi[j] = c;
  }
  if (n <= 4) { q->left = s; q->n = n; return; }
  // (cut where the surface area heuristic says, 16 bins)
  float best = 1e30f; int ba = -1, bc = 0;
  for (int a = 0; a < 3; a++) {
    float w = chi[a] - clo[a]; if (w < 1e-6f) continue;
    int cnt[16] = {0}; float l[16][6]; for (int i = 0; i < 16; i++) for (int j = 0; j < 3; j++) { l[i][j] = 1e9; l[i][j + 3] = -1e9; }
    for (int i = s; i < s + n; i++) { float *b = bb[ix[i]]; int k2 = (int)(((b[a] + b[a + 3]) / 2 - clo[a]) / w * 15.999f); cnt[k2]++;
      for (int j = 0; j < 3; j++) { if (b[j] < l[k2][j]) l[k2][j] = b[j]; if (b[j + 3] > l[k2][j + 3]) l[k2][j + 3] = b[j + 3]; } }
    float ra[16]; int rc[16]; float r[6] = {1e9, 1e9, 1e9, -1e9, -1e9, -1e9}; int c = 0;
    for (int i = 15; i > 0; i--) { c += cnt[i]; for (int j = 0; j < 3; j++) { if (l[i][j] < r[j]) r[j] = l[i][j]; if (l[i][j + 3] > r[j + 3]) r[j + 3] = l[i][j + 3]; }
      float x = r[3] - r[0], y = r[4] - r[1], z = r[5] - r[2]; ra[i] = c ? x * y + y * z + z * x : 0; rc[i] = c; }
    float f[6] = {1e9, 1e9, 1e9, -1e9, -1e9, -1e9}; c = 0;
    for (int i = 0; i < 15; i++) { c += cnt[i]; for (int j = 0; j < 3; j++) { if (l[i][j] < f[j]) f[j] = l[i][j]; if (l[i][j + 3] > f[j + 3]) f[j + 3] = l[i][j + 3]; }
      if (!c || !rc[i + 1]) continue; float x = f[3] - f[0], y = f[4] - f[1], z = f[5] - f[2], cost = c * (x * y + y * z + z * x) + rc[i + 1] * ra[i + 1];
      if (cost < best) { best = cost; ba = a; bc = i; } }
  }
  int m = s;
  if (ba < 0) m = s + n / 2;
  else { float w = chi[ba] - clo[ba]; for (int i = s; i < s + n; i++) { float *b = bb[ix[i]]; if ((int)(((b[ba] + b[ba + 3]) / 2 - clo[ba]) / w * 15.999f) <= bc) { int t = ix[i]; ix[i] = ix[m]; ix[m++] = t; } } }
  int L = nn; nn += 2; q->left = L; q->n = 0;
  build(L, s, m - s); build(L + 1, m, s + n - m);
}
static float shoot(V o, V d, float far) {
  float id[3] = {1 / d.x, 1 / d.y, 1 / d.z}, oo[3] = {o.x, o.y, o.z}; int st[64], sp = 0; st[sp++] = 0;
  while (sp) {
    Node *q = &nd[st[--sp]]; float t0 = 0, t1 = far;
    for (int j = 0; j < 3; j++) { float a = (q->lo[j] - oo[j]) * id[j], b = (q->hi[j] - oo[j]) * id[j]; if (a > b) { float t = a; a = b; b = t; } if (a > t0) t0 = a; if (b < t1) t1 = b; }
    if (t0 > t1) continue;
    if (!q->n) { st[sp++] = q->left; st[sp++] = q->left + 1; continue; }
    for (int i = q->left; i < q->left + q->n; i++) {
      B *b = &bl[ix[i]]; V p = cross(d, b->e2); float det = dot(b->e1, p); if (fabsf(det) < 1e-12f) continue;
      float inv = 1 / det; V s = sub(o, b->a); float u = dot(s, p) * inv; if (u < 0 || u > 1) continue;
      V r = cross(s, b->e1); float v = dot(d, r) * inv; if (v < 0 || u + v > 1) continue;
      float t = dot(b->e2, r) * inv; if (t > 1e-5f && t < far) far = t;
    }
  }
  return far;
}
#define RAYS 320
static V dirs[RAYS];
// the light at a point: near things close it in (up to 45 cm away), what sees out of a window is lit by the sky
static float light(V p, V n) {
  V t = fabsf(n.z) < 0.9f ? norm(cross((V){0, 0, 1}, n)) : norm(cross((V){1, 0, 0}, n)), b = cross(n, t), o = add(p, mul(n, 0.0015f));
  float near = 0, sky = 0;
  for (int i = 0; i < RAYS; i++) {
    V d = add(add(mul(t, dirs[i].x), mul(b, dirs[i].y)), mul(n, dirs[i].z));
    float h = shoot(o, d, 6.0f);
    near += h >= 0.45f ? 1 : powf(h / 0.45f, 0.6f);
    if (h >= 6.0f) sky += d.z > 0 ? 1.0f : 0.45f;
  }
  near /= RAYS; sky /= RAYS;
  float s = 1 - expf(-sky / 0.10f);
  return near * (0.42f + 0.58f * s);
}
// lights once worked out are kept (corners shared by triangles)
#define HB (1 << 22)
typedef struct { int32_t k[6]; float v; int full; } H;
static H *ht;
static pthread_mutex_t lk[256];
static float lightAt(V p, V n) {
  int32_t k[6] = {lrintf(p.x * 5000), lrintf(p.y * 5000), lrintf(p.z * 5000), lrintf(n.x * 24), lrintf(n.y * 24), lrintf(n.z * 24)};
  uint32_t h = 2166136261u; for (int i = 0; i < 6; i++) { h ^= (uint32_t)k[i]; h *= 16777619u; h ^= h >> 13; }
  for (uint32_t i = h & (HB - 1);; i = (i + 1) & (HB - 1)) {
    pthread_mutex_lock(&lk[i & 255]);
    if (!ht[i].full) { pthread_mutex_unlock(&lk[i & 255]); float v = light(p, n); pthread_mutex_lock(&lk[i & 255]); if (!ht[i].full) { memcpy(ht[i].k, k, 24); ht[i].v = v; ht[i].full = 1; } pthread_mutex_unlock(&lk[i & 255]); return v; }
    if (!memcmp(ht[i].k, k, 24)) { float v = ht[i].v; pthread_mutex_unlock(&lk[i & 255]); return v; }
    pthread_mutex_unlock(&lk[i & 255]);
  }
}
typedef struct { C c[3]; float l[3]; uint32_t tag; } O;
typedef struct { O *o; int n, cap; } Out;
static void put(Out *w, const C *c, const float *l, uint32_t tag) {
  if (w->n == w->cap) { w->cap = w->cap ? w->cap * 2 : 4096; w->o = realloc(w->o, w->cap * sizeof(O)); }
  O *o = &w->o[w->n++]; memcpy(o->c, c, sizeof(o->c)); memcpy(o->l, l, sizeof(o->l)); o->tag = tag;
}
static C mid(const C *a, const C *b) { C m; m.p = mul(add(a->p, b->p), 0.5f); m.n = norm(add(a->n, b->n)); m.u = (a->u + b->u) / 2; m.v = (a->v + b->v) / 2; return m; }
static float STEP = 0.045f;
static void cut(Out *w, const C *c, const float *l, uint32_t tag, float fine, int deep) {
  V e[3] = {sub(c[1].p, c[0].p), sub(c[2].p, c[1].p), sub(c[0].p, c[2].p)}; float d[3]; int big = 0;
  for (int i = 0; i < 3; i++) { d[i] = sqrtf(dot(e[i], e[i])); if (d[i] > d[big]) big = i; }
  if (d[big] > fine && deep < 14) {
    int need = d[big] > 0.22f; float lm[3] = {0}; C m[3];
    for (int i = 0; i < 3; i++) { m[i] = mid(&c[i], &c[(i + 1) % 3]); }
    if (!need) { for (int i = 0; i < 3 && !need; i++) if (d[i] > fine) { lm[i] = lightAt(m[i].p, m[i].n); if (fabsf(lm[i] - (l[i] + l[(i + 1) % 3]) / 2) > STEP * (d[big] > 0.05f ? 1 : 1.6f)) need = 1; }
      if (!need && d[big] > 0.04f) { C g; g.p = mul(add(add(c[0].p, c[1].p), c[2].p), 1 / 3.f); g.n = norm(add(add(c[0].n, c[1].n), c[2].n)); if (fabsf(lightAt(g.p, g.n) - (l[0] + l[1] + l[2]) / 3) > STEP) need = 1; } }
    if (need) { // (across its longest side: thin triangles stay few, and neighbours cut the same side alike)
      int i = big, j = (i + 1) % 3, k = (i + 2) % 3; float v = lightAt(m[i].p, m[i].n);
      C a[3] = {c[i], m[i], c[k]}, b[3] = {m[i], c[j], c[k]}; float la[3] = {l[i], v, l[k]}, lb[3] = {v, l[j], l[k]};
      cut(w, a, la, tag, fine, deep + 1); cut(w, b, lb, tag, fine, deep + 1); return;
    }
  }
  put(w, c, l, tag);
}
static T *tr; static int nt, np; static float (*pr)[6]; static float *pl; static int next_; static pthread_mutex_t nx = PTHREAD_MUTEX_INITIALIZER; static Out outs[16];
static void *work(void *a) {
  Out *w = a;
  for (;;) {
    pthread_mutex_lock(&nx); int s = next_; next_ += 64; pthread_mutex_unlock(&nx);
    if (s >= nt + np) return 0;
    for (int i = s; i < s + 64 && i < nt + np; i++) {
      if (i >= nt) { float *q = pr[i - nt]; pl[i - nt] = lightAt((V){q[0], q[1], q[2]}, (V){q[3], q[4], q[5]}); continue; }
      T *t = &tr[i]; float l[3]; for (int j = 0; j < 3; j++) l[j] = lightAt(t->c[j].p, t->c[j].n);
      cut(w, t->c, l, t->tag, t->fine, 0);
    }
  }
}
int main(int argc, char **argv) {
  if (argc < 3) return 2;
  FILE *f = fopen(argv[1], "rb"); uint32_t h[3]; if (!f || fread(h, 4, 3, f) != 3) return 1;
  nt = h[0]; nb = h[1]; np = h[2];
  tr = malloc(nt * sizeof(T) + 1); bl = malloc(nb * sizeof(B)); bb = malloc(nb * 24); ix = malloc(nb * 4); nd = malloc(nb * 2 * sizeof(Node) + 64); pr = malloc(np * 24 + 1); pl = malloc(np * 4 + 1);
  if (fread(tr, sizeof(T), nt, f) != (size_t)nt) return 1;
  for (int i = 0; i < nb; i++) { V p[3]; if (fread(p, 36, 1, f) != 1) return 1; bl[i] = (B){p[0], sub(p[1], p[0]), sub(p[2], p[0])}; ix[i] = i;
    float *b = bb[i]; b[0] = fminf(p[0].x, fminf(p[1].x, p[2].x)); b[1] = fminf(p[0].y, fminf(p[1].y, p[2].y)); b[2] = fminf(p[0].z, fminf(p[1].z, p[2].z)); b[3] = fmaxf(p[0].x, fmaxf(p[1].x, p[2].x)); b[4] = fmaxf(p[0].y, fmaxf(p[1].y, p[2].y)); b[5] = fmaxf(p[0].z, fmaxf(p[1].z, p[2].z)); }
  if (np && fread(pr, 24, np, f) != (size_t)np) return 1;
  fclose(f);
  build(0, 0, nb);
  for (int i = 0; i < RAYS; i++) { float u = (i + 0.5f) / RAYS, a = i * 2.39996323f, r = sqrtf(u); dirs[i] = (V){r * cosf(a), r * sinf(a), sqrtf(1 - u)}; }
  ht = calloc(HB, sizeof(H)); for (int i = 0; i < 256; i++) pthread_mutex_init(&lk[i], 0);
  int th = argc > 3 ? atoi(argv[3]) : 2; pthread_t id[16];
  for (int i = 0; i < th; i++) pthread_create(&id[i], 0, work, &outs[i]);
  uint32_t n = 0; for (int i = 0; i < th; i++) { pthread_join(id[i], 0); n += outs[i].n; }
  f = fopen(argv[2], "wb"); fwrite(&n, 4, 1, f);
  for (int i = 0; i < th; i++) for (int j = 0; j < outs[i].n; j++) { O *o = &outs[i].o[j]; for (int k = 0; k < 3; k++) { fwrite(&o->c[k], 32, 1, f); fwrite(&o->l[k], 4, 1, f); } fwrite(&o->tag, 4, 1, f); }
  fwrite(pl, 4, np, f); fclose(f);
  printf("%d triangles in, %u out, %d probes\n", nt, n, np); return 0;
}
