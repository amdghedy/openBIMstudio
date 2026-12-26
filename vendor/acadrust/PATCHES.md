# Patched copy of acadrust 0.6.8

Vendored because the upstream crate cannot round-trip one raster-image field we
need. The crate is MPL-2.0; this copy keeps its licence and adds the single
change below. Wired in `cad-engine-rust/Cargo.toml` with `[patch.crates-io]`.

## Change: a raster image keeps its inverted clip through a DWG save

**File:** `src/io/dwg/dwg_stream_writers/object_writer/entities.rs`, `write_raster_image`
**Upstream behaviour:** the "clip is inverted" bit was written as a literal
`false`, so any image whose clip keeps what is *outside* the boundary was saved
as a normal inside crop. The reader side already turns that bit back into
`ClipMode::Inside`, so the loss was one-way and silent.

```diff
-            self.writer.write_bit(false); // clip is inverted
+            self.writer.write_bit(
+                e.clip_boundary.clip_mode == crate::entities::raster_image::ClipMode::Inside,
+            );
```

**Why we need it:** openBIMstudio's DWG export goes through this writer, and the
user's rule is that every option must work on DWG, not only DXF. Without the
change an inverted clip survives the DXF path and disappears on the DWG path.

**Drop it when:** upstream writes the bit from `clip_mode`. Re-apply by hand if
the vendored copy is updated to a newer crate version.

## Change: DXF group 290 keeps its meaning

**File:** `src/io/dxf/reader/section_reader.rs`, the `IMAGE` entity reader, group 290
**Upstream behaviour:** 290 = 1 was mapped to `ClipMode::Inside`. The enum names
the mode by what it *hides*, so `Inside` means "hide the inside" (show what is
outside the boundary), which is the opposite of what group 290 = 1 states: keep
what is inside. Every inside crop therefore became an inverted one as soon as it
went through the crate, and a DWG save wrote that inverted meaning into the file.

```diff
-                        img.clip_boundary.clip_mode = if v {
-                            ClipMode::Inside
-                        } else {
-                            ClipMode::Outside
-                        };
+                        img.clip_boundary.clip_mode = if v {
+                            ClipMode::Outside
+                        } else {
+                            ClipMode::Inside
+                        };
```
