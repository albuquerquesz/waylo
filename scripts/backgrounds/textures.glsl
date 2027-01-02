#version 300 es
// Background textures ported from Metal to GLSL ES 3.00.
// Based on https://github.com/runelay/scrunny (Sources/Textures.swift), MIT License,
// Copyright (c) 2026 Scrunny contributors. Full notice in ATTRIBUTIONS.md.
// PAINT is replaced by the entry point of the texture family (see generate-textures.mjs).
precision highp float; precision highp int;
uniform vec2 uSize; uniform vec2 uOffset; uniform int uKind; uniform float uSeed; uniform vec4 uColors[5]; out vec4 outColor;
float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = p - i;
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    float a = hash(i);
    float b = hash(i + vec2(1, 0));
    float c = hash(i + vec2(0, 1));
    float d = hash(i + vec2(1, 1));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p, int octaves) {
    float total = 0.0;
    float gain = 0.5;
    float reach = 0.0;
    for (int i = 0; i < octaves; i++) {
        total += gain * noise(p);
        reach += gain;
        p = vec2(0.8 * p.x - 0.6 * p.y, 0.6 * p.x + 0.8 * p.y) * 2.03 + 17.3;
        gain *= 0.5;
    }
    return total / reach;
}
vec2 turn(vec2 p, float angle) {
    float c = cos(angle);
    float s = sin(angle);
    return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}
vec3 ramp(float t) {
    t = clamp(t, 0.0, 1.0) * 4.0;
    int i = min(int(t), 3);
    return mix(uColors[i].rgb, uColors[i + 1].rgb, smoothstep(0.0, 1.0, t - float(i)));
}
vec3 liquid(vec2 p) {
    vec2 s = vec2(uSeed * 7.31, uSeed * 3.17);
    vec2 q = turn(p, -0.55 + 0.21 * uSeed) * vec2(0.9, 1.9);
    vec2 a = vec2(fbm(q * 1.1 + s, 4), fbm(q * 1.1 + s + 5.2, 4)) - 0.5;
    vec2 b = vec2(fbm(q + 3.2 * a + s + 1.7, 4), fbm(q + 3.2 * a + s + 9.2, 4)) - 0.5;
    float h = fbm(q + 3.6 * b + s, 4);
    float bands = h * 9.0 + a.x * 3.0;
    float wave = 0.5 + 0.5 * sin(bands * 3.14159);
    float body = smoothstep(0.12, 0.88, wave);
    float tone = 0.08 + 0.62 * body * smoothstep(0.22, 0.62, h + 0.35 * b.y + 0.1);
    float vein = pow(1.0 - abs(2.0 * fract(bands * 1.5 + b.x * 2.0) - 1.0), 14.0);
    tone += 0.3 * vein * body;
    tone -= 0.3 * pow(1.0 - abs(2.0 * fract(bands * 0.5 + 0.3) - 1.0), 10.0);
    return ramp(tone);
}
const int glyphs[84]=int[84](0, 0, 0, 0, 0, 0, 0,0, 0, 0, 0, 0, 12, 12,0, 12, 12, 0, 12, 12, 0,0, 0, 0, 31, 0, 0, 0,0, 4, 4, 31, 4, 4, 0,0, 0, 17, 10, 4, 10, 17,0, 0, 15, 16, 14, 1, 30,15, 16, 16, 14, 1, 1, 30,14, 17, 19, 21, 25, 17, 14,14, 17, 17, 14, 17, 17, 14,10, 10, 31, 10, 31, 10, 10,14, 17, 23, 21, 23, 16, 14);
float shape(vec2 p, float seed) {
    vec2 s = vec2(seed * 5.13, seed * 2.71);
    vec2 q = turn(p, 0.5 + seed * 0.37) * 1.75;
    vec2 a = vec2(fbm(q * 1.2 + s, 3), fbm(q * 1.2 + s + 7.7, 3)) - 0.5;
    float ridge = 1.0 - abs(2.0 * fbm(q * vec2(0.9, 1.5) + 2.6 * a + s, 4) - 1.0);
    float mass = fbm(q * 0.9 + 1.4 * a + s + 21.0, 3);
    return smoothstep(0.5, 0.97, ridge) * smoothstep(0.26, 0.54, mass);
}
vec3 ascii(vec2 p) {
    vec2 cell = vec2(0.0125, 0.0195);
    vec2 id = floor(p / cell);
    vec2 local = p / cell - id;
    vec2 center = (id + 0.5) * cell;
    float light = shape(center, uSeed);
    vec3 under = ramp(0.02 + 0.3 * shape(p + 0.02, uSeed) + 0.12 * fbm(p * 1.5 + uSeed, 3));
    float level = light * 11.0 + (hash(id + uSeed) - 0.5) * 2.2 * step(0.04, light);
    int index = clamp(int(round(level)), 0, 11);
    vec2 grid = vec2(local.x * 6.0 - 0.5, local.y * 8.4 - 0.7);
    ivec2 px = ivec2(floor(grid));
    float ink = 0.0;
    if (px.x >= 0 && px.x < 5 && px.y >= 0 && px.y < 7) {
        ink = float((glyphs[index*7+px.y] >> (4 - px.x)) & 1);
    }
    return mix(under, ramp(0.4 + 0.6 * light), ink * (0.35 + 0.65 * light));
}
vec3 glass(vec2 p) {
    float ribs = 15.0;
    float x = p.x * ribs;
    float local = fract(x) - 0.5;
    float bend = local * 2.0;
    vec2 q = vec2(p.x + 0.17 * bend * abs(bend) - 0.05 * bend, p.y);
    vec2 s = vec2(uSeed * 4.1, uSeed * 1.9);
    vec2 a = vec2(fbm(q * 0.9 + s, 2), fbm(q * 0.9 + s + 4.4, 2)) - 0.5;
    float t = fbm(q * 0.95 + 1.9 * a + s + 2.0, 2);
    t = smoothstep(0.2, 0.86, t);
    vec3 c = ramp(t);
    float edge = smoothstep(0.36, 0.5, abs(local));
    c *= 1.0 - 0.32 * edge * step(0.0, local);
    c += 0.13 * smoothstep(0.3, 0.46, -local) * (1.0 - smoothstep(0.46, 0.5, -local));
    return c;
}
float relief(vec2 p, float seed) {
    vec2 s = vec2(seed * 3.7, seed * 6.1);
    vec2 q = turn(p, 0.4 + seed * 0.29);
    vec2 a = vec2(fbm(q * 0.9 + s, 2), fbm(q * 0.9 + s + 3.3, 2)) - 0.5;
    return fbm(q * vec2(0.9, 1.5) + 2.4 * a + s, 2);
}
vec3 chrome(vec2 p) {
    float e = 0.004;
    float h = relief(p, uSeed);
    vec2 g = vec2(relief(p + vec2(e, 0), uSeed) - h, relief(p + vec2(0, e), uSeed) - h) / e;
    vec3 n = normalize(vec3(-g * 1.5, 1.0));
    float sky = n.y * 0.62 + n.x * 0.38 + h * 1.1;
    float mirror = 0.5 + 0.5 * sin(sky * 7.0 + 1.2);
    float tone = mix(mirror, 0.5 + 0.5 * sin(sky * 15.0 + n.x * 5.0), 0.3);
    vec3 c = ramp(tone * 0.9);
    float glint = pow(max(0.0, dot(n, normalize(vec3(-0.45, -0.55, 0.72)))), 38.0);
    return c + glint * 0.45 * uColors[4].rgb;
}
float fold(vec2 p, float seed) {
    vec2 s = vec2(seed * 2.9, seed * 5.3);
    vec2 q = turn(p, 0.65 + seed * 0.17);
    float bend = fbm(q * vec2(0.7, 1.1) + s, 2) * 5.0;
    float wide = sin(q.y * 7.0 + bend * 2.6);
    float fine = sin(q.y * 17.0 + bend * 5.2 + 2.0 * noise(q * 1.7 + s));
    return wide * 0.085 + fine * 0.022 * (0.4 + noise(q * 1.4 + s + 5.0));
}
vec3 silk(vec2 p) {
    float e = 0.002;
    float h = fold(p, uSeed);
    vec2 g = vec2(fold(p + vec2(e, 0), uSeed) - h, fold(p + vec2(0, e), uSeed) - h) / e;
    vec3 n = normalize(vec3(-g * 1.5, 1.0));
    float light = 0.5 + 0.5 * dot(n, normalize(vec3(-0.55, -0.7, 0.35)));
    float sheen = pow(max(0.0, dot(n, normalize(vec3(-0.3, -0.45, 0.84)))), 16.0);
    float depth = smoothstep(-0.1, 0.1, h);
    return ramp(0.6 * pow(light, 1.7) * (0.55 + 0.45 * depth) + 0.42 * sheen);
}
float field(vec2 p, float seed) {
    vec2 s = vec2(seed * 2.3, seed * 4.9);
    vec2 a = vec2(fbm(p * 1.1 + s, 2), fbm(p * 1.1 + s + 6.1, 2)) - 0.5;
    return smoothstep(0.2, 0.86, fbm(p * 1.25 + 2.4 * a + s, 2));
}
float dots(vec2 p, float angle, float pitch, float seed, float shift) {
    vec2 q = turn(p, angle) / pitch;
    vec2 id = floor(q) + 0.5;
    float level = field(turn(id * pitch, -angle), seed + shift);
    float radius = 0.7 * sqrt(level) * smoothstep(0.02, 0.12, level);
    return 1.0 - smoothstep(radius - 0.05, radius + 0.05, length(q - id));
}
vec3 halftone(vec2 p) {
    vec3 c = uColors[0].rgb;
    c = mix(c, uColors[2].rgb, dots(p, 0.35, 0.021, uSeed, 0.0));
    float level = field(p, uSeed + 1.7);
    float second = dots(p, 1.1, 0.021, uSeed, 1.7) * smoothstep(0.4, 0.7, level);
    return mix(c, uColors[3].rgb, second);
}
vec3 halo(vec2 p) {
    float side = fract(uSeed * 0.5) < 0.25 ? 1.0 : 0.0;
    vec2 center = vec2(mix(0.4, 1.2, side), 0.5 + 0.2 * sin(uSeed * 2.4));
    vec2 d = p - center;
    float radius = 0.5;
    float angle = atan(d.y, d.x);
    float sway = 0.5 + 0.5 * sin(angle + uSeed * 1.3);
    float reach = mix(0.32, 0.72, sway);
    float t = (length(d) - radius) / reach;
    vec3 warm = mix(uColors[1].rgb, uColors[2].rgb, smoothstep(0.0, 0.3 + 0.35 * sway, t));
    warm = mix(warm, uColors[3].rgb, smoothstep(0.12, 0.62, t) * (1.0 - 0.75 * sway));
    vec3 c = mix(warm, uColors[4].rgb, smoothstep(0.18, 1.0, t));
    vec3 disk = mix(uColors[0].rgb, uColors[2].rgb, 0.4 * smoothstep(0.55, 0.0, length(p - center + vec2(0.3, 0.1))) * step(dot(uColors[4].rgb, vec3(0.33)), 0.4));
    return mix(disk, c, smoothstep(-0.035, 0.03, length(d) - radius));
}
vec3 ray(vec2 p) {
    float flip = fract(uSeed * 0.5) < 0.25 ? -1.0 : 1.0;
    vec2 q = vec2((p.x - 0.8) * flip, p.y - 0.5);
    float slope = 0.42 + 0.09 * sin(uSeed * 3.1);
    float d = (q.y - slope * q.x + 0.12 * q.x * q.x + 0.2) / sqrt(1.0 + slope * slope);
    float wide = d > 0.0 ? 0.13 : 0.2;
    float tone = 0.62 * exp(-abs(d) / wide) + 0.42 * exp(-d * d / 0.0011);
    tone += 0.36 * smoothstep(0.55, 1.15, q.y + 0.5 + 0.25 * q.x) * (0.7 + 0.3 * fbm(p * 1.4 + uSeed, 2));
    tone *= 0.82 + 0.3 * fbm(vec2(q.x * 1.3 + uSeed, d * 2.0), 2);
    return ramp(tone);
}
vec3 crystal(vec2 p) {
    vec2 q = turn(p, 0.62) * 15.0;
    vec2 id = floor(q);
    vec2 f = q - id;
    vec2 apex = 0.5 + 0.44 * (vec2(hash(id + uSeed), hash(id + uSeed + 41.0)) - 0.5);
    vec2 v = f - apex;
    vec2 a = vec2(0, 0) - apex;
    vec2 b = vec2(1, 0) - apex;
    vec2 c = vec2(1, 1) - apex;
    vec2 e = vec2(0, 1) - apex;
    float ca = a.x * v.y - a.y * v.x;
    float cb = b.x * v.y - b.y * v.x;
    float cc = c.x * v.y - c.y * v.x;
    float ce = e.x * v.y - e.y * v.x;
    float face = ca >= 0.0 && cb < 0.0 ? 0.0 : cb >= 0.0 && cc < 0.0 ? 1.0 : cc >= 0.0 && ce < 0.0 ? 2.0 : 3.0;
    vec2 key = id * 4.0 + vec2(face, uSeed * 9.0);
    float split = step(0.0, dot(v, vec2(hash(key + 3.0) - 0.5, hash(key + 8.0) - 0.5)));
    key += split * 57.0;
    vec2 tilt = vec2(hash(key), hash(key + 19.0)) - 0.5;
    vec2 lens = p + tilt * 0.34 + v * 0.05 * (hash(key + 5.0) - 0.5);
    vec2 s = vec2(uSeed * 3.3, uSeed * 7.7);
    vec2 w = vec2(fbm(lens * 0.8 + s, 2), fbm(lens * 0.8 + s + 5.0, 2)) - 0.5;
    float t = smoothstep(0.24, 0.76, fbm(lens * 0.95 + 1.6 * w + s, 2));
    float lit = 0.72 + 0.5 * hash(key + 27.0) + 0.35 * dot(v, tilt * 2.0);
    vec3 color = ramp(t * 0.86) * lit;
    float glint = smoothstep(0.86, 1.0, hash(key + 71.0)) * smoothstep(0.75, 0.0, length(v));
    return color + glint * 0.6 * uColors[4].rgb;
}
vec3 scene(vec2 p) {
    vec2 s = vec2(uSeed * 6.7, uSeed * 2.9);
    float horizon = 0.62;
    vec3 sky = mix(uColors[0].rgb, uColors[1].rgb, 0.65 * smoothstep(0.1, horizon, p.y));
    vec2 cp = vec2(p.x * 1.7, p.y * 3.1) + s;
    float puff = fbm(cp + 0.9 * (fbm(cp * 1.3 + 4.0, 3) - 0.5), 5);
    float cloud = smoothstep(0.47, 0.63, puff);
    float shade = smoothstep(0.42, 0.72, fbm(cp + vec2(0.05, 0.16), 5));
    vec3 vapor = mix(min(uColors[1].rgb * 1.08, 1.0), mix(uColors[0].rgb, uColors[1].rgb, 0.5), shade * 0.75);
    vec3 c = mix(sky, vapor, cloud);
    float far = horizon - 0.13 * fbm(vec2(p.x * 1.8 + s.x, 3.0), 4);
    vec3 mountain = mix(uColors[2].rgb, uColors[0].rgb, 0.45);
    c = mix(c, mountain * (0.85 + 0.3 * noise(p * 30.0)), smoothstep(0.0, 0.006, p.y - far));
    float ground = horizon + 0.05 * (fbm(vec2(p.x * 1.3 + s.y, 9.0), 3) - 0.5);
    float depth = clamp((p.y - ground) / (1.0 - ground), 0.0, 1.0);
    float patches = fbm(vec2(p.x * 2.2, p.y * 9.0) + s, 4);
    vec3 field = mix(uColors[3].rgb, uColors[4].rgb, smoothstep(0.35, 0.66, patches));
    float blade = noise(vec2(p.x * mix(160.0, 70.0, depth) + 3.0 * noise(p * 14.0), p.y * 16.0 + s.x));
    field *= mix(0.95, 0.62 + 0.72 * blade, depth);
    field = mix(field, uColors[2].rgb, 0.45 * smoothstep(0.5, 0.72, fbm(p * vec2(3.0, 7.0) + s + 30.0, 4)));
    c = mix(c, field, smoothstep(0.0, 0.005, p.y - ground));
    float edge = max(smoothstep(0.5, 0.0, p.x), 0.8 * smoothstep(1.15, 1.6, p.x));
    float crown = 0.03 + 0.5 * edge * (0.45 + 0.75 * fbm(vec2(p.x * 5.0 + s.x, 1.0), 2));
    crown += 0.07 * (fbm(p * 22.0 + s, 3) - 0.5) + 0.03 * (noise(p * 75.0) - 0.5);
    float trees = smoothstep(0.0, 0.006, p.y - (ground + 0.03 - crown)) * smoothstep(0.012, 0.0, p.y - ground - 0.05 - 0.03 * noise(vec2(p.x * 40.0, 2.0)));
    float leaf = fbm(p * 34.0 + s, 3);
    vec3 wood = mix(uColors[2].rgb * 0.55, mix(uColors[2].rgb, uColors[3].rgb, 0.6), smoothstep(0.42, 0.72, leaf));
    return mix(c, wood, trees);
}
const float bayer[16]=float[16](0.0,8.0,2.0,10.0,12.0,4.0,14.0,6.0,3.0,11.0,1.0,9.0,15.0,7.0,13.0,5.0);
vec3 landscape(vec2 p) {
    if (fract(uSeed * 0.5) < 0.25) {
        float cell = 1.0 / 168.0;
        vec2 id = floor(p / cell);
        vec3 c = scene((id + 0.5) * cell);
        ivec2 at = ivec2(id) & 3;
        float threshold = (bayer[at.y * 4 + at.x] + 0.5) / 16.0 - 0.5;
        return floor(clamp(c + threshold * 0.2, 0.0, 1.0) * 6.0 + 0.5) / 6.0;
    }
    vec2 spot = p;
    float relief = 0.0;
    float tint = 0.0;
    for (int layer = 0; layer < 2; layer++) {
        float size = layer == 0 ? 0.034 : 0.019;
        float best = layer == 0 ? -1.0 : 0.35;
        vec2 home = floor(p / size);
        for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
                vec2 id = home + vec2(x, y);
                vec2 key = id + float(layer) * 131.0 + uSeed * 17.0;
                float rank = hash(key);
                if (rank <= best) { continue; }
                vec2 center = (id + 0.5 + 0.7 * (vec2(hash(key + 7.0), hash(key + 13.0)) - 0.5)) * size;
                float angle = (center.y > 0.64 ? 1.25 : 0.25) + 1.5 * (noise(center * 5.0 + uSeed) - 0.5) + 0.5 * (hash(key + 23.0) - 0.5);
                vec2 v = turn(p - center, -angle) / size;
                float ragged = 0.1 * noise(vec2(v.y * 18.0, rank * 90.0));
                if (abs(v.x) > 1.0 - ragged * 2.0 || abs(v.y) > 0.42 - 0.12 * v.x * v.x) { continue; }
                best = rank;
                spot = center + (p - center) * 0.25;
                relief = noise(vec2(v.x * 1.6 + rank * 50.0, v.y * 16.0)) - 0.5 - 0.45 * v.y;
                tint = hash(key + 31.0) - 0.5;
            }
        }
    }
    float weave = sin(p.x * 1000.0) * sin(p.y * 1000.0);
    return scene(spot) * (1.0 + 0.24 * relief + 0.14 * tint + 0.03 * weave);
}
float sheet(float d, float sharp, float fall) {
    float t = max(d, 0.0) / fall;
    return smoothstep(-sharp, sharp, d) * exp(-t * t);
}
float bump(float x, float width) {
    return exp(-x * x / (width * width));
}
float bend(vec2 q, float rise, float steep, float curve) {
    float t = tanh(steep * q.x);
    float slope = rise * steep * (1.0 - t * t) + 2.0 * curve * q.x;
    return (rise * t + curve * q.x * q.x - q.y) / sqrt(1.0 + slope * slope);
}
vec3 flow(vec2 p) {
    vec3 deep = uColors[0].rgb;
    vec3 blue = uColors[1].rgb;
    vec3 pale = uColors[2].rgb;
    vec3 warm = uColors[3].rgb;
    vec3 gold = uColors[4].rgb;
    vec2 q = p - vec2(0.8, 0.5);
    if (uSeed < 1.5) {
        float d = bend(q, 0.4, 3.4, 0.0);
        vec3 c = mix(deep, blue, 0.85 * exp(min(d, 0.0) / 0.16) + 0.25 * smoothstep(0.2, 0.9, q.x));
        float over = smoothstep(-0.006, 0.012 + 0.05 * abs(q.x), d);
        vec3 light = mix(mix(pale, blue, smoothstep(0.1, 0.34, d)), deep, smoothstep(0.26, 0.62, d));
        c = mix(c, light, over);
        float lens = bump(q.x - 0.3 - 0.4 * d, 0.36);
        vec3 heat = mix(gold, warm, smoothstep(0.015, 0.13, d));
        c = mix(c, mix(pale, vec3(1.0, 0.72, 0.8), 0.8), over * 0.9 * bump(q.x - 0.12, 0.55) * bump(d - 0.2, 0.15));
        return mix(c, heat, over * smoothstep(0.12, 0.62, lens) * smoothstep(0.31, 0.12, d));
    }
    if (uSeed < 2.5) {
        float upper = q.y + 0.13 - 0.08 * tanh(3.0 * (q.x + 0.1)) - 0.05 * q.x;
        float lower = q.y + 0.02 + 0.17 * tanh(2.6 * (q.x + 0.12));
        vec3 c = mix(blue, deep, smoothstep(0.05, 0.42, -upper + 0.18 * q.x));
        c = mix(c, pale, 0.6 * smoothstep(0.012, -0.012, upper) * exp(min(upper, 0.0) / 0.13));
        float gap = smoothstep(-0.01, 0.02, upper) * smoothstep(0.012, -0.004, lower);
        c = mix(c, mix(deep, pale, bump(q.x - 0.02, 0.2)), gap);
        c = mix(c, mix(warm, gold, 0.5), 0.95 * bump(upper - 0.004, 0.017) * smoothstep(0.32, -0.2, q.x));
        float over = smoothstep(-0.004, 0.01, lower) * smoothstep(-0.012, 0.02, upper);
        c = mix(c, mix(pale, blue, smoothstep(0.22, 0.6, lower)), over);
        vec2 h = vec2(q.x - 0.42, q.y - 0.16 - 0.1 * q.x);
        float bowl = length(h * vec2(h.x > 0.0 ? 0.3 : 1.0, 2.1));
        float ring = bowl - 0.33;
        float glow = (ring < 0.0 ? bump(ring, 0.24) : bump(ring, 0.13)) * smoothstep(-0.13, 0.1, h.y + 0.04 - 0.1 * h.x);
        vec3 heat = mix(warm, gold, smoothstep(0.02, -0.16, ring));
        return mix(c, heat, over * 0.95 * glow);
    }
    if (uSeed < 3.5) {
        float d = bend(turn(q, -0.12), 0.34, 2.6, -0.12);
        float e = bend(turn(q - vec2(0.16, 0.1), -0.12), 0.42, 3.0, -0.1);
        vec3 c = mix(deep, blue, 0.75 * exp(-abs(d + 0.12) / 0.22) + 0.3 * smoothstep(0.0, 0.9, q.x));
        c = mix(c, blue, sheet(d, 0.02, 0.42));
        c = mix(c, pale, sheet(d, 0.012 + 0.06 * abs(q.x), 0.15));
        c = mix(c, warm, 0.8 * bump(d + 0.012, 0.03) * bump(q.x + 0.05, 0.4));
        float under = smoothstep(0.02, -0.02, e);
        vec3 body = mix(mix(gold, warm, smoothstep(0.02, 0.1, -e)), mix(deep, blue, 0.5), smoothstep(0.12, 0.34, -e));
        c = mix(c, body, under * smoothstep(-0.1, 0.3, q.x) * smoothstep(-0.5, -0.05, -e));
        return mix(c, pale, 0.95 * bump(e - 0.012, 0.045 + 0.03 * abs(q.x)));
    }
    float d = bend(turn(q, 0.1), 0.36, 2.8, 0.0);
    vec3 c = mix(deep * 0.75, deep, smoothstep(-0.5, 0.5, q.y));
    float pinch = 0.12 + 0.34 * smoothstep(0.0, 0.7, abs(q.x - 0.06));
    c = mix(c, blue, 0.95 * sheet(d, 0.03, pinch * 1.55));
    c = mix(c, pale, 0.95 * sheet(d, 0.02, pinch * 0.8) * smoothstep(-0.95, -0.1, q.x));
    c = mix(c, blue, 0.9 * exp(min(d, 0.0) / 0.24) * smoothstep(0.0, -0.03, d) * smoothstep(-0.12, 0.45, q.x));
    float tail = smoothstep(0.02, -0.03, d) * exp(min(d, 0.0) / 0.16) * bump(q.x - 0.2, 0.3);
    c = mix(c, mix(warm, gold, smoothstep(0.1, 0.55, q.x)), tail);
    c = mix(c, warm, 0.85 * bump(d + 0.004, 0.028) * bump(q.x + 0.12, 0.42));
    return mix(c, gold, 0.75 * bump(d - pinch * 0.95, 0.07) * bump(q.x - 0.1, 0.28));
}
float star(vec2 v, float size) {
    v = abs(v) / size;
    float core = exp(-dot(v, v) * 14.0);
    float cross = exp(-v.x * 22.0 - v.y * 2.6) + exp(-v.y * 22.0 - v.x * 2.6);
    return min(1.0, core + 0.9 * cross + 0.12 * exp(-length(v) * 3.0));
}
float dust(vec2 p, float seed, float amount) {
    vec2 cell = p * 190.0;
    vec2 id = floor(cell);
    vec2 spot = 0.25 + 0.5 * vec2(hash(id + seed), hash(id + seed + 37.0));
    return step(1.0 - amount, hash(id + seed + 71.0)) * smoothstep(0.24, 0.05, length(cell - id - spot));
}
vec3 cosmos(vec2 p) {
    vec3 deep = uColors[0].rgb;
    vec3 blue = uColors[1].rgb;
    vec3 pale = uColors[2].rgb;
    vec3 warm = uColors[3].rgb;
    vec3 gold = uColors[4].rgb;
    vec2 q = p - vec2(0.8, 0.5);
    if (uSeed < 1.5) {
        float line = 0.2 + 0.05 * q.x;
        float up = line - q.y;
        vec3 c = mix(deep, blue, exp(-max(up, 0.0) / 0.3));
        float comet = q.x - 0.42 + 0.62 * (1.0 - exp(-max(up, 0.0) / 0.13)) + 0.25 * up;
        float beam = comet > 0.0 ? bump(comet, 0.42) : bump(comet, 0.035 + 0.1 * up);
        c = mix(c, pale, 0.9 * beam * exp(-max(up, 0.0) / 0.17));
        c = mix(c, gold, 0.85 * bump(up - 0.1 + 0.12 * (q.x + 0.2), 0.05) * bump(q.x + 0.22, 0.26));
        c = mix(c, warm, 0.95 * bump(up - 0.012 - 0.03 * smoothstep(0.4, -0.5, q.x), 0.034) * smoothstep(0.95, 0.1, q.x));
        c = mix(c, pale, bump(up, 0.012) * smoothstep(-0.2, 0.5, q.x));
        float under = max(-up, 0.0);
        float shaft = q.x - 0.5 + 2.6 * under;
        vec3 ground = mix(deep * 0.35, blue, 0.95 * bump(shaft, 0.16 + 1.1 * under) * smoothstep(0.5, 0.05, under));
        ground = mix(ground, warm, 0.7 * bump(shaft, 0.3) * exp(-under / 0.03));
        c = mix(c, ground, smoothstep(-0.004, 0.02 + 0.02 * smoothstep(-0.2, 0.5, q.x), -up));
        return c;
    }
    if (uSeed < 2.5) {
        vec2 v = turn(q - vec2(-0.3, 0.02), 0.22);
        float d = v.x - sqrt(v.y * v.y * 2.6 + 0.05) + 0.224;
        d /= sqrt(1.0 + 1.6 * smoothstep(0.0, 0.4, abs(v.y)));
        float reach = 1.0 + 1.3 * smoothstep(0.0, 0.6, abs(v.y));
        vec3 c = mix(deep, blue, 0.9 * exp(-max(-d, 0.0) / 0.2) * smoothstep(0.3 * reach, 0.04, d));
        c = mix(c, pale, 0.95 * bump(d - 0.035, (d < 0.035 ? 0.04 : 0.06) * reach) * smoothstep(-0.62, 0.0, v.y));
        c = mix(c, warm, 0.6 * bump(d - 0.12, 0.05) * bump(v.y + 0.33, 0.17));
        return c;
    }
    if (uSeed < 3.5) {
        float line = 0.12;
        float y = q.y - line;
        vec3 c = mix(mix(deep, blue, 0.62), blue, smoothstep(-0.6, 0.0, y));
        float depth = max(y, 0.0);
        float wave = q.x - 0.05 - 0.26 * sin(depth * 15.0 + 0.6) * exp(-depth * 1.2);
        vec3 sea = mix(deep, blue, 0.75 * smoothstep(0.06, 0.4, depth + 0.12 * q.x) + 0.25 * noise(vec2(q.x * 2.0, depth * 9.0)));
        sea = mix(sea, pale, 0.92 * bump(wave, 0.09 + 0.7 * depth) * smoothstep(0.0, 0.02, depth) * smoothstep(0.2, 0.09, depth));
        float swell = depth - 0.24 - 0.13 * q.x;
        sea = mix(sea, pale, 0.85 * sheet(swell, 0.05, 0.11) * smoothstep(1.0, -0.3, q.x + 0.3));
        c = mix(c, sea, smoothstep(-0.008, 0.014, y));
        c = mix(c, warm, 0.8 * bump(y - 0.028 - 0.05 * (q.x - 0.2), 0.007) * bump(q.x - 0.22, 0.13));
        return c;
    }
    float rim = length(q - vec2(-0.25, 1.5)) - 1.25;
    float air = max(rim, 0.0);
    float day = smoothstep(-1.0, 0.1, q.x);
    vec3 c = mix(deep, blue, 0.95 * exp(-air / 0.42));
    c = mix(c, pale, 0.95 * day * exp(-air / 0.13));
    vec2 v = turn(q - vec2(0.08, -0.17), -0.3);
    float arc = v.y - 0.3 * v.x * v.x + 0.05 * sin(v.x * 4.0);
    float span = smoothstep(0.72, 0.1, abs(v.x));
    c = mix(c, pale, 0.9 * span * (arc < 0.0 ? bump(arc, 0.05 + 0.14 * span) : bump(arc, 0.02)));
    c = mix(c, mix(gold, warm, smoothstep(-0.02, 0.014, arc)), 0.95 * bump(arc - 0.002, 0.018) * bump(v.x - 0.2, 0.26));
    c = mix(c, mix(warm, gold, smoothstep(0.0, 0.03, rim)), 0.95 * bump(rim - 0.004, 0.022) * smoothstep(-0.95, -0.1, q.x));
    c = mix(c, deep * 0.7, smoothstep(0.004, -0.03, rim));
    return c;
}
vec3 stars(vec2 p) {
    vec3 blue = uColors[1].rgb;
    vec3 pale = uColors[2].rgb;
    vec3 warm = uColors[3].rgb;
    vec3 gold = uColors[4].rgb;
    vec2 q = p - vec2(0.8, 0.5);
    if (uSeed < 1.5) {
        return star(q - vec2(-0.42, -0.3), 0.024) * mix(blue, pale, 0.5)
            + star(q - vec2(0.3, -0.36), 0.026) * pale
            + star(q - vec2(0.56, -0.2), 0.02) * warm
            + star(q - vec2(-0.1, -0.22), 0.02) * warm
            + star(q - vec2(0.12, -0.12), 0.018) * gold
            + star(q - vec2(-0.62, -0.08), 0.02) * pale;
    }
    if (uSeed < 2.5) {
        return (star(q - vec2(0.02, -0.3), 0.05) + star(q - vec2(-0.56, 0.2), 0.042)) * pale;
    }
    if (uSeed < 3.5) {
        return (star(q - vec2(0.3, 0.15), 0.03) + star(q - vec2(0.02, -0.19), 0.085)) * pale;
    }
    return star(q - vec2(-0.5, -0.3), 0.045) * pale;
}
float speckle(vec2 g, float seed) {
    return 0.65 * noise(g + seed) + 0.35 * noise(turn(g, 0.9) * 1.7 + seed + 53.0) - 0.5;
}
vec3 grainy(vec2 p) {
    vec2 g = p * 820.0;
    float s = uSeed * 13.0;
    vec2 spray = vec2(speckle(g, s + 211.0), speckle(g, s + 467.0));
    vec3 c = clamp(uKind == 10 ? flow(p + spray * 0.013) : cosmos(p + spray * 0.013), 0.0, 1.0);
    float light = dot(c, vec3(0.3, 0.5, 0.2));
    c += speckle(g, s) * (0.12 + 0.08 * light * (1.0 - light) * 4.0);
    vec2 cell = p * 430.0;
    vec2 id = floor(cell);
    vec2 spot = 0.3 + 0.4 * vec2(hash(id + s), hash(id + s + 37.0));
    float mote = smoothstep(0.42, 0.12, length(cell - id - spot)) * step(0.94 - 0.1 * light, hash(id + s + 71.0));
    float pick = hash(id + s + 97.0);
    vec3 tint = pick < 0.35 ? vec3(1.0, 0.42, 0.36) : (pick < 0.5 ? vec3(1.0, 0.8, 0.45) : (pick < 0.7 ? vec3(0.35, 0.75, 1.0) : vec3(1.0)));
    c = mix(c, tint, mote * (0.15 + 0.35 * hash(id + s + 131.0)) * (0.35 + 0.65 * light));
    c += vec3(1.0) * dust(p, s, 0.004) * 0.4;
    return uKind == 11 ? c + stars(p) : c;
}
vec3 paint(vec2 p){ return PAINT(p); }
void main(){
 vec2 at=vec2(gl_FragCoord.x+uOffset.x-.5,uSize.y-(gl_FragCoord.y+uOffset.y)-.5);
 vec3 total=vec3(0.0);
 for(int y=0;y<2;y++)for(int x=0;x<2;x++)total+=clamp(paint((at+(vec2(x,y)+.5)*.5)/uSize.y),0.0,1.0);
 vec3 c=total*.25;
 float grain=hash(floor(at*1600.0/uSize.y)+uSeed*13.0)-.5;
 c+=grain*(uKind==1||uKind==5||uKind>=8?.012:(uKind==6||uKind==7?.085:.035));
 outColor=vec4(clamp(c,0.0,1.0),1.0);
}
