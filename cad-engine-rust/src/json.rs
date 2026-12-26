//! Hand-rolled JSON serializer for the subset of the acadrust drawing model
//! that openBIMstudio's renderer consumes. Written directly against the
//! acadrust structs instead of serde so the bridge builds inside a small
//! memory budget (serde's derive over the full document model OOMs a 4 GB
//! sandbox).

use acadrust::document::{CadDocument, HeaderVariables};
use acadrust::entities::hatch::{BoundaryEdge, BoundaryPath, Hatch, HatchPatternLine};
use acadrust::entities::polyline::{Polyline, Polyline2D};
use acadrust::entities::{
    EntityCommon, EntityType, LwPolyline,
    MText, MultiLeader, Spline, Table, Text,
};
use acadrust::tables::{BlockRecord, DimStyle, Layer, LineType, TextStyle};
use acadrust::types::{Color, LineWeight, Transparency};

/// Minimal JSON writer: appends directly into an owned String.
///
/// State machine: `awaiting_value` is true between a key and its value (or
/// between `[`/`{` and the first element), so separators are emitted exactly
/// once where needed.
struct W {
    out: String,
    /// Layer handle -> layer name. A viewport names the layers it freezes by
    /// handle (DXF group 331 / the DWG handle list), and the viewer hides
    /// layers by name, so the names are resolved once per document here.
    layer_names: std::collections::HashMap<u64, String>,
    awaiting_value: bool,
    /// Whether the container currently being written already has an element.
    has_element: bool,
    /// Parent container `has_element` flags, saved across nesting.
    stack: Vec<bool>,
}

fn num(v: f64) -> String {
    if !v.is_finite() {
        return "null".into();
    }
    if v == v.trunc() && v.abs() < 9.0e15 {
        format!("{}", v as i64)
    } else {
        format!("{}", v)
    }
}

impl W {
    fn new(cap: usize) -> Self {
        W {
            out: String::with_capacity(cap),
            layer_names: std::collections::HashMap::new(),
            awaiting_value: false,
            has_element: false,
            stack: Vec::with_capacity(16),
        }
    }

    /// Array element separator: push a comma unless this is the first element
    /// or we are directly after a key.
    fn sep(&mut self) {
        if self.awaiting_value {
            self.awaiting_value = false;
            self.has_element = true;
            return;
        }
        if self.has_element {
            self.out.push(',');
        }
        self.has_element = true;
    }

    fn key(&mut self, k: &str) {
        if !self.awaiting_value && self.has_element {
            self.out.push(',');
        }
        self.awaiting_value = true;
        self.has_element = true;
        self.out.push('"');
        self.out.push_str(k);
        self.out.push_str("\":");
    }

    fn kv_str(&mut self, k: &str, v: &str) {
        self.key(k);
        self.str_val(v);
        self.awaiting_value = false;
    }

    fn kv_num(&mut self, k: &str, v: f64) {
        self.key(k);
        self.out.push_str(&num(v));
        self.awaiting_value = false;
    }

    fn kv_int(&mut self, k: &str, v: i64) {
        self.key(k);
        self.out.push_str(&v.to_string());
        self.awaiting_value = false;
    }

    fn kv_bool(&mut self, k: &str, v: bool) {
        self.key(k);
        self.out.push_str(if v { "true" } else { "false" });
        self.awaiting_value = false;
    }

    fn kv_point(&mut self, k: &str, p: &acadrust::types::Vector3) {
        self.key(k);
        self.point(p);
        self.awaiting_value = false;
    }

    fn point(&mut self, p: &acadrust::types::Vector3) {
        self.out
            .push_str(&format!("[{},{},{}]", num(p.x), num(p.y), num(p.z)));
        self.awaiting_value = false;
    }

    /// Verbatim, already-valid JSON text (compact numeric rows).
    fn raw(&mut self, t: &str) {
        self.out.push_str(t);
        self.awaiting_value = false;
    }

    fn point2(&mut self, x: f64, y: f64) {
        self.out.push_str(&format!("[{},{}]", num(x), num(y)));
        self.awaiting_value = false;
    }

    fn begin_obj(&mut self) {
        self.sep();
        self.out.push('{');
        let parent = core::mem::replace(&mut self.has_element, false);
        self.stack.push(parent);
        self.awaiting_value = false;
    }

    fn end_obj(&mut self) {
        self.out.push('}');
        self.has_element = self.stack.pop().unwrap_or(true);
        self.awaiting_value = false;
    }

    fn begin_arr(&mut self, k: &str) {
        self.key(k);
        self.out.push('[');
        let parent = core::mem::replace(&mut self.has_element, false);
        self.stack.push(parent);
        self.awaiting_value = false;
    }

    fn end_arr(&mut self) {
        self.out.push(']');
        self.has_element = self.stack.pop().unwrap_or(true);
        self.awaiting_value = false;
    }

    fn str_val(&mut self, v: &str) {
        self.out.push('"');
        for c in v.chars() {
            match c {
                '"' => self.out.push_str("\\\""),
                '\\' => self.out.push_str("\\\\"),
                '\n' => self.out.push_str("\\n"),
                '\r' => self.out.push_str("\\r"),
                '\t' => self.out.push_str("\\t"),
                c if (c as u32) < 0x20 => self.out.push_str(&format!("\\u{:04x}", c as u32)),
                c => self.out.push(c),
            }
        }
        self.out.push('"');
    }
}

fn color_json(w: &mut W, c: &Color) {
    w.begin_obj();
    match c {
        Color::ByLayer => {
            w.kv_str("t", "byLayer");
        }
        Color::ByBlock => {
            w.kv_str("t", "byBlock");
        }
        Color::None => {
            w.kv_str("t", "none");
        }
        Color::Index(i) => {
            w.kv_str("t", "index");
            w.kv_int("v", *i as i64);
        }
        Color::Rgb { r, g, b } => {
            w.kv_str("t", "rgb");
            w.kv_int("r", *r as i64);
            w.kv_int("g", *g as i64);
            w.kv_int("b", *b as i64);
        }
    }
    w.end_obj();
}

fn line_weight_json(w: &mut W, lw: &LineWeight) {
    match lw {
        LineWeight::ByLayer => w.kv_str("lineWeight", "byLayer"),
        LineWeight::ByBlock => w.kv_str("lineWeight", "byBlock"),
        LineWeight::Default => w.kv_str("lineWeight", "default"),
        LineWeight::Value(v) => w.kv_int("lineWeight", *v as i64),
    };
}

fn transparency_json(w: &mut W, t: &Transparency) {
    match t {
        Transparency::ByLayer => {}
        Transparency::ByBlock => {
            w.kv_str("transparency", "byBlock");
        }
        Transparency::Explicit(v) => {
            if *v > 0 {
                w.kv_int("transparency", *v as i64);
            }
        }
    }
}

fn write_common(w: &mut W, c: &EntityCommon) {
    w.kv_str("handle", &format!("{:x}", c.handle.value()));
    w.kv_str("layer", &c.layer);
    w.key("color");
    color_json(w, &c.color);
    line_weight_json(w, &c.line_weight);
    if c.has_linetype() {
        w.kv_str("lineType", &c.linetype);
    }
    if (c.linetype_scale - 1.0).abs() > f64::EPSILON {
        w.kv_num("ltScale", c.linetype_scale);
    }
    transparency_json(w, &c.transparency);
    if c.invisible {
        w.kv_bool("invisible", true);
    }
    if let Some(mode) = c.entity_mode {
        if mode == 1 {
            w.kv_bool("paperSpace", true);
        }
    }
}

fn vertex2_list(w: &mut W, pts: &[acadrust::types::Vector2]) {
    for p in pts {
        w.sep();
        w.point2(p.x, p.y);
    }
}

/// DXF alignment codes: 72 → 0 left / 1 center / 2 right / 3 aligned /
/// 4 middle / 5 fit; 73 → 0 baseline / 1 bottom / 2 middle / 3 top.
#[allow(unreachable_patterns)]
fn halign_code(v: &acadrust::entities::text::TextHorizontalAlignment) -> i64 {
    use acadrust::entities::text::TextHorizontalAlignment as H;
    match v {
        H::Left => 0,
        H::Center => 1,
        H::Right => 2,
        H::Aligned => 3,
        H::Middle => 4,
        H::Fit => 5,
        _ => 0,
    }
}

#[allow(unreachable_patterns)]
fn valign_code(v: &acadrust::entities::text::TextVerticalAlignment) -> i64 {
    use acadrust::entities::text::TextVerticalAlignment as V;
    match v {
        V::Baseline => 0,
        V::Bottom => 1,
        V::Middle => 2,
        V::Top => 3,
        _ => 0,
    }
}

// ---------------------------------------------------------------- entities

fn write_entity(w: &mut W, e: &EntityType) {
    match e {
        EntityType::Point(x) => {
            w.begin_obj();
            w.kv_str("type", "POINT");
            write_common(w, &x.common);
            w.kv_point("position", &x.location);
            w.end_obj();
        }
        EntityType::Line(x) => {
            w.begin_obj();
            w.kv_str("type", "LINE");
            write_common(w, &x.common);
            w.kv_point("start", &x.start);
            w.kv_point("end", &x.end);
            w.end_obj();
        }
        EntityType::Circle(x) => {
            w.begin_obj();
            w.kv_str("type", "CIRCLE");
            write_common(w, &x.common);
            w.kv_point("center", &x.center);
            w.kv_num("radius", x.radius);
            w.end_obj();
        }
        EntityType::Arc(x) => {
            w.begin_obj();
            w.kv_str("type", "ARC");
            write_common(w, &x.common);
            w.kv_point("center", &x.center);
            w.kv_num("radius", x.radius);
            w.kv_num("startAngle", x.start_angle);
            w.kv_num("endAngle", x.end_angle);
            w.end_obj();
        }
        EntityType::Ellipse(x) => {
            w.begin_obj();
            w.kv_str("type", "ELLIPSE");
            write_common(w, &x.common);
            w.kv_point("center", &x.center);
            w.kv_point("majorAxis", &x.major_axis);
            w.kv_num("axisRatio", x.minor_axis_ratio);
            w.kv_num("startParam", x.start_parameter);
            w.kv_num("endParam", x.end_parameter);
            w.end_obj();
        }
        EntityType::LwPolyline(x) => write_lwpolyline(w, x),
        EntityType::Polyline2D(x) => write_polyline2d(w, x),
        EntityType::Polyline3D(x) => {
            w.begin_obj();
            w.kv_str("type", "POLYLINE3D");
            write_common(w, &x.common);
            w.begin_arr("vertices");
            for v in &x.vertices {
                w.sep();
                w.point(&v.position);
            }
            w.end_arr();
            w.end_obj();
        }
        EntityType::Polyline(x) => write_legacy_polyline(w, x),
        EntityType::Spline(x) => write_spline(w, x),
        EntityType::Text(x) => write_text(w, x),
        EntityType::MText(x) => write_mtext(w, x),
        EntityType::Dimension(x) => write_dimension(w, x),
        EntityType::Hatch(x) => write_hatch(w, x),
        EntityType::Solid(x) => {
            w.begin_obj();
            w.kv_str("type", if x.is_trace { "TRACE" } else { "SOLID" });
            write_common(w, &x.common);
            w.kv_point("c1", &x.first_corner);
            w.kv_point("c2", &x.second_corner);
            w.kv_point("c3", &x.third_corner);
            w.kv_point("c4", &x.fourth_corner);
            w.end_obj();
        }
        EntityType::Face3D(x) => {
            w.begin_obj();
            w.kv_str("type", "3DFACE");
            write_common(w, &x.common);
            w.kv_point("c1", &x.first_corner);
            w.kv_point("c2", &x.second_corner);
            w.kv_point("c3", &x.third_corner);
            w.kv_point("c4", &x.fourth_corner);
            w.end_obj();
        }
        EntityType::Insert(x) => write_insert(w, x),
        EntityType::Block(x) => {
            w.begin_obj();
            w.kv_str("type", "BLOCK");
            write_common(w, &x.common);
            w.kv_str("name", &x.name);
            w.kv_point("basePoint", &x.base_point);
            w.end_obj();
        }
        EntityType::BlockEnd(_) => {
            w.begin_obj();
            w.kv_str("type", "ENDBLK");
            w.end_obj();
        }
        EntityType::Ray(x) => {
            w.begin_obj();
            w.kv_str("type", "RAY");
            write_common(w, &x.common);
            w.kv_point("start", &x.base_point);
            w.kv_point("direction", &x.direction);
            w.end_obj();
        }
        EntityType::XLine(x) => {
            w.begin_obj();
            w.kv_str("type", "XLINE");
            write_common(w, &x.common);
            w.kv_point("start", &x.base_point);
            w.kv_point("direction", &x.direction);
            w.end_obj();
        }
        EntityType::Viewport(x) => {
            w.begin_obj();
            w.kv_str("type", "VIEWPORT");
            write_common(w, &x.common);
            w.kv_int("id", x.id as i64);
            w.kv_point("center", &x.center);
            w.kv_num("width", x.width);
            w.kv_num("height", x.height);
            w.kv_point("viewCenter", &x.view_center);
            w.kv_num("viewHeight", x.view_height);
            w.kv_num("twist", x.twist_angle);
            // Per-viewport layer freeze (AutoCAD VPLAYER): the layers hidden
            // through this viewport only. Written as names because that is what
            // the viewer's viewport record carries.
            if !x.frozen_layers.is_empty() {
                let names: Vec<String> = x
                    .frozen_layers
                    .iter()
                    .filter_map(|h| w.layer_names.get(&h.value()).cloned())
                    .collect();
                if !names.is_empty() {
                    w.begin_arr("frozenLayers");
                    for n in &names {
                        w.sep();
                        w.str_val(n);
                    }
                    w.end_arr();
                }
            }
            w.end_obj();
        }
        EntityType::AttributeDefinition(x) => {
            w.begin_obj();
            w.kv_str("type", "ATTDEF");
            write_common(w, &x.common);
            w.kv_str("tag", &x.tag);
            w.kv_str("prompt", &x.prompt);
            w.kv_str("value", &x.default_value);
            w.kv_point("position", &x.insertion_point);
            w.kv_num("height", x.height);
            w.kv_num("rotation", x.rotation);
            w.kv_bool("invisible", x.text_generation_flags & 1 != 0);
            w.end_obj();
        }
        EntityType::AttributeEntity(x) => {
            w.begin_obj();
            w.kv_str("type", "ATTRIB");
            write_common(w, &x.common);
            w.kv_str("tag", &x.tag);
            w.kv_str("value", &x.value);
            w.kv_point("position", &x.insertion_point);
            w.kv_num("height", x.height);
            w.kv_num("rotation", x.rotation);
            w.end_obj();
        }
        EntityType::Leader(x) => {
            w.begin_obj();
            w.kv_str("type", "LEADER");
            write_common(w, &x.common);
            w.kv_str("dimStyle", &x.dimension_style);
            w.kv_bool("arrowEnabled", x.arrow_enabled);
            w.kv_num("textHeight", x.text_height);
            w.begin_arr("vertices");
            for v in &x.vertices {
                w.sep();
                w.point(v);
            }
            w.end_arr();
            w.end_obj();
        }
        EntityType::MLine(x) => {
            w.begin_obj();
            w.kv_str("type", "MLINE");
            write_common(w, &x.common);
            w.kv_str("style", &x.style_name);
            w.kv_point("position", &x.start_point);
            w.kv_num("scale", x.scale_factor);
            w.kv_int("justification", x.justification as i64);
            w.kv_bool("closed", x.is_closed());
            w.kv_bool("noStartCap", x.flags.contains(acadrust::entities::MLineFlags::NO_START_CAPS));
            w.kv_bool("noEndCap", x.flags.contains(acadrust::entities::MLineFlags::NO_END_CAPS));
            if let Some(h) = x.style_handle {
                w.kv_str("styleHandle", &format!("{:x}", h.value()));
            }
            w.begin_arr("vertices");
            for v in &x.vertices {
                w.sep();
                w.point(&v.position);
            }
            w.end_arr();
            w.begin_arr("miters");
            for v in &x.vertices {
                w.sep();
                w.point(&v.miter);
            }
            w.end_arr();
            w.end_obj();
        }
        EntityType::Mesh(x) => {
            w.begin_obj();
            w.kv_str("type", "MESH");
            write_common(w, &x.common);
            w.begin_arr("vertices");
            for v in &x.vertices {
                w.sep();
                w.point(v);
            }
            w.end_arr();
            w.begin_arr("faces");
            for f in &x.faces {
                w.sep();
                w.raw("[");
                for (i, ix) in f.vertices.iter().enumerate() {
                    if i > 0 {
                        w.raw(",");
                    }
                    w.raw(&ix.to_string());
                }
                w.raw("]");
            }
            w.end_arr();
            w.end_obj();
        }
        EntityType::PolygonMesh(x) => {
            w.begin_obj();
            w.kv_str("type", "POLYGONMESH");
            write_common(w, &x.common);
            w.kv_int("m", x.m_vertex_count as i64);
            w.kv_int("n", x.n_vertex_count as i64);
            w.kv_bool("closedM", x.is_closed_m());
            w.kv_bool("closedN", x.is_closed_n());
            w.begin_arr("vertices");
            for v in &x.vertices {
                w.sep();
                w.point(&v.location);
            }
            w.end_arr();
            w.end_obj();
        }
        EntityType::PolyfaceMesh(x) => {
            w.begin_obj();
            w.kv_str("type", "POLYFACE");
            write_common(w, &x.common);
            w.begin_arr("vertices");
            for v in &x.vertices {
                w.sep();
                w.point(&v.location);
            }
            w.end_arr();
            w.begin_arr("faces");
            for f in &x.faces {
                w.sep();
                w.raw(&format!("[{},{},{},{}]", f.index1, f.index2, f.index3, f.index4));
            }
            w.end_arr();
            w.end_obj();
        }
        EntityType::Solid3D(x) => write_solid_wires(w, "3DSOLID", &x.common, &x.wires),
        EntityType::Region(x) => write_solid_wires(w, "REGION", &x.common, &x.wires),
        EntityType::Body(x) => write_solid_wires(w, "BODY", &x.common, &x.wires),
        EntityType::RasterImage(x) => {
            w.begin_obj();
            w.kv_str("type", "IMAGE");
            write_common(w, &x.common);
            w.kv_point("position", &x.insertion_point);
            w.kv_num("width", x.width());
            w.kv_num("height", x.height());
            w.kv_point("u", &x.u_vector);
            w.kv_point("v", &x.v_vector);
            w.key("size");
            w.point2(x.size.x, x.size.y);
            w.awaiting_value = false;
            w.kv_str("file", &x.file_path);
            // The clipping the drawing states travels with the reference: the
            // boundary in pixel coordinates, whether clipping is on at all and
            // which side of the boundary survives. Without these a DWG reopened
            // in the app drew the whole picture, whatever the file said.
            w.kv_bool("clipOn", x.clipping_enabled);
            // acadrust names the mode by what it hides: ClipMode::Outside hides
            // the outside (the normal crop), ClipMode::Inside hides the inside.
            // Our model asks the opposite question - clipInside means "keep what
            // is inside the boundary" - so the mapping crosses over.
            w.kv_bool(
                "clipInside",
                matches!(x.clip_boundary.clip_mode, acadrust::entities::ClipMode::Outside),
            );
            w.kv_int(
                "clipType",
                match x.clip_boundary.clip_type {
                    acadrust::entities::ClipType::Rectangular => 1,
                    acadrust::entities::ClipType::Polygonal => 2,
                },
            );
            w.begin_arr("clip");
            for vertex in &x.clip_boundary.vertices {
                w.sep();
                w.point2(vertex.x, vertex.y);
            }
            w.end_arr();
            w.end_obj();
        }
        EntityType::Ole2Frame(x) => {
            w.begin_obj();
            w.kv_str("type", "OLE2FRAME");
            write_common(w, &x.common);
            w.kv_point("upperLeft", &x.upper_left_corner);
            w.kv_point("lowerRight", &x.lower_right_corner);
            w.kv_str("sourceApplication", &x.source_application);
            // No second "handle" and no second "paperSpace": write_common
            // already emitted the hex handle and the paper-space flag, and a
            // duplicate key is worse than useless - JSON keeps the last one, so
            // an integer handle would stop the frame matching its block record.
            // The cached picture is classified, never emitted: the kind and its
            // size decide how the frame is drawn, and the bytes are the
            // drawing's own private content.
            if let Some(p) = x.presentation() {
                use acadrust::entities::OlePresentation as P;
                let (kind, len) = match &p {
                    P::Raster(b) => ("raster", b.len()),
                    P::Dib(b) => ("dib", b.len()),
                    P::Emf(b) => ("emf", b.len()),
                    P::Wmf(b) => ("wmf", b.len()),
                };
                w.kv_str("presentation", kind);
                w.kv_int("presentationBytes", len as i64);
                // The first four bytes are a format signature, not content: it
                // tells a WMF (d7cdc69a placeable header) from a bare EMF
                // (00000001 header record), which is what decides the decoder.
                if let P::Wmf(b) | P::Emf(b) | P::Raster(b) | P::Dib(b) = &p {
                    let sig = &b[..b.len().min(4)];
                    w.kv_str("signature", &sig.iter().map(|x| format!("{x:02x}")).collect::<String>());
                }
            }
            w.end_obj();
        }
        EntityType::Shape(x) => {
            w.begin_obj();
            w.kv_str("type", "SHAPE");
            write_common(w, &x.common);
            w.kv_str("name", &x.shape_name);
            w.kv_int("shapeNumber", x.shape_number as i64);
            w.kv_point("position", &x.insertion_point);
            w.kv_num("size", x.size);
            w.kv_num("rotation", x.rotation);
            if !x.style_name.is_empty() {
                w.kv_str("style", &x.style_name);
            }
            w.end_obj();
        }
        EntityType::Tolerance(x) => {
            w.begin_obj();
            w.kv_str("type", "TOLERANCE");
            write_common(w, &x.common);
            w.kv_point("position", &x.insertion_point);
            w.kv_str("text", &x.text);
            w.end_obj();
        }
        EntityType::Helix(x) => {
            w.begin_obj();
            w.kv_str("type", "HELIX");
            write_common(w, &x.common);
            w.kv_point("start", &x.start_point);
            w.kv_point("axis", &x.axis_vector);
            w.kv_point("base", &x.axis_base_point);
            w.kv_num("radius", x.radius);
            w.kv_num("turns", x.turns);
            w.kv_num("turnHeight", x.turn_height);
            w.kv_bool("handedness", x.handedness);
            w.end_obj();
        }
        EntityType::Wipeout(x) => {
            w.begin_obj();
            w.kv_str("type", "WIPEOUT");
            write_common(w, &x.common);
            w.kv_point("position", &x.insertion_point);
            w.kv_point("u", &x.u_vector);
            w.kv_point("v", &x.v_vector);
            w.key("size");
            w.point2(x.size.x, x.size.y);
            w.kv_bool("clipEnabled", x.clipping_enabled);
            w.kv_int("clipType", x.clip_type as i16 as i64);
            w.begin_arr("clip");
            for c in &x.clip_boundary_vertices {
                w.sep();
                w.point2(c.x, c.y);
            }
            w.end_arr();
            w.end_obj();
        }
        EntityType::MultiLeader(x) => write_mleader(w, x),
        EntityType::Table(x) => write_table(w, x),
        EntityType::Unknown(x) => {
            w.begin_obj();
            w.kv_str("type", "UNKNOWN");
            write_common(w, &x.common);
            w.end_obj();
        }
        other => {
            // Fallback for variants without dedicated geometry yet (3D solids,
            // regions, bodies, surfaces, tables, lights, proxy entities…):
            // still emit the common block so the entity is counted and shown
            // in the database status report.
            //
            // The variant name goes with it: an object we cannot draw is still an
            // object we should be able to name, and "UNSUPPORTED" alone leaves a
            // drawing's blind spots anonymous. Diagnostic only - it changes no
            // geometry.
            let dbg = format!("{:?}", other);
            let class = dbg
                .split(|c: char| c == '(' || c == ' ' || c == '{')
                .next()
                .unwrap_or("UNKNOWN")
                .to_string();
            w.begin_obj();
            w.kv_str("type", "UNSUPPORTED");
            w.kv_str("class", &class);
            write_common(w, other.common());
            w.end_obj();
        }
    }
}

/// 3DSOLID / REGION / BODY: AutoCAD stores the wireframe edges (and, for solids, isolines) of the body with the entity.
/// Those wires are what a 2D viewer can draw without an ACIS kernel.
fn write_solid_wires(w: &mut W, kind: &str, common: &EntityCommon, wires: &[acadrust::entities::Wire]) {
    w.begin_obj();
    w.kv_str("type", "SOLIDWIRE");
    write_common(w, common);
    w.kv_str("kind", kind);
    w.begin_arr("wires");
    for wire in wires {
        if wire.points.len() < 2 {
            continue;
        }
        w.sep();
        w.raw("[");
        for (i, p) in wire.points.iter().enumerate() {
            if i > 0 {
                w.raw(",");
            }
            w.raw(&format!("[{},{},{}]", num(p.x), num(p.y), num(p.z)));
        }
        w.raw("]");
    }
    w.end_arr();
    w.end_obj();
}

/// MLEADER: text plus every leader line (arrow-to-landing polyline) of every root.
fn write_mleader(w: &mut W, x: &MultiLeader) {
    let c = &x.context;
    w.begin_obj();
    w.kv_str("type", "MLEADER");
    write_common(w, &x.common);
    w.kv_str("text", &c.text_string);
    w.kv_point("textLocation", &c.text_location);
    w.kv_num("textHeight", c.text_height);
    w.kv_num("textRotation", c.text_rotation);
    w.kv_num("textWidth", c.text_width);
    w.kv_point("contentBase", &c.content_base_point);
    // Content type and block content (#866): a multileader whose content is a
    // block carries no text string and can carry no leader points, so without
    // these fields it arrives empty and the viewer drops it. Emit what the
    // context holds, and the block can be drawn as the reference it is.
    w.kv_str(
        "contentType",
        if c.has_block_contents { "block" } else if !c.text_string.trim().is_empty() { "text" } else { "none" },
    );
    if c.has_block_contents {
        if let Some(h) = c.block_content_handle {
            w.kv_str("blockHandle", &format!("{:x}", h.value()));
        }
        w.kv_point("blockLocation", &c.block_content_location);
        w.kv_point("blockScale", &c.block_content_scale);
        w.kv_num("blockRotation", c.block_rotation.to_degrees());
    }
    w.begin_arr("lines");
    for root in &c.leader_roots {
        for ln in &root.lines {
            let path = leader_line_path(x, root, ln);
            if path.len() < 2 {
                continue;
            }
            w.sep();
            w.out.push('[');
            for (i, p) in path.iter().enumerate() {
                if i > 0 {
                    w.out.push(',');
                }
                w.point(p);
            }
            w.out.push(']');
            w.awaiting_value = false;
        }
    }
    w.end_arr();
    w.end_obj();
}

/// One leader line's full polyline: its own vertices, arrow tip first, then the
/// root's connection point where the landing starts, then the landing itself.
///
/// ACAD does not store the landing point on the line. A straight leader line in
/// the file carries a single vertex, the arrow tip, and the point it runs to
/// lives on the leader root. acadrust's own explode does exactly this
/// (`src/entities/modification/explode/leaders.rs`, `leader_line_path`: "ACAD
/// stores that last point on the root only, so a straight leader is a
/// single-vertex line", plus `landing_line` for the dogleg run along the root's
/// direction for its landing distance). Emitting only the stored vertices is
/// why eight multileaders in a reflected-ceiling plan drew their notes and no
/// leader at all: every one of their twelve lines is a single-vertex line, so
/// each was dropped for having fewer than two points (#867).
fn leader_line_path(
    ml: &MultiLeader,
    root: &acadrust::entities::multileader::LeaderRoot,
    line: &acadrust::entities::multileader::LeaderLine,
) -> Vec<acadrust::types::Vector3> {
    let mut path = line.points.clone();
    let connection = root.connection_point;
    let differs = |a: &acadrust::types::Vector3, b: &acadrust::types::Vector3| {
        (a.x - b.x).abs() > 1e-9 || (a.y - b.y).abs() > 1e-9 || (a.z - b.z).abs() > 1e-9
    };
    if path.last().is_none_or(|last| differs(last, &connection)) {
        path.push(connection);
    }
    if ml.enable_dogleg && root.landing_distance > 0.0 {
        let direction_length = root.direction.length();
        if direction_length > f64::EPSILON {
            let landing =
                connection + root.direction * (root.landing_distance / direction_length);
            if path.last().is_none_or(|last| differs(last, &landing)) {
                path.push(landing);
            }
        }
    }
    path
}

/// TABLE: insertion, direction, column widths, row heights and the text of every cell.
fn write_table(w: &mut W, x: &Table) {
    w.begin_obj();
    w.kv_str("type", "TABLE");
    write_common(w, &x.common);
    w.kv_point("position", &x.insertion_point);
    w.kv_point("dir", &x.horizontal_direction);
    w.kv_str("block", &x.block_name);
    w.begin_arr("colWidths");
    for c in &x.columns {
        w.sep();
        w.out.push_str(&num(c.width));
        w.awaiting_value = false;
    }
    w.end_arr();
    w.begin_arr("rowHeights");
    for r in &x.rows {
        w.sep();
        w.out.push_str(&num(r.height));
        w.awaiting_value = false;
    }
    w.end_arr();
    let mut text_height = 0.0_f64;
    w.begin_arr("cells");
    for r in &x.rows {
        w.sep();
        w.out.push('[');
        for (i, cell) in r.cells.iter().enumerate() {
            if i > 0 {
                w.out.push(',');
            }
            let mut t: &str = "";
            if let Some(c0) = cell.contents.first() {
                t = if !c0.value.formatted_value.is_empty() {
                    c0.value.formatted_value.as_str()
                } else {
                    c0.value.text.as_str()
                };
                if text_height == 0.0 && c0.text_height > 0.0 {
                    text_height = c0.text_height;
                }
            }
            w.str_val(t);
        }
        w.out.push(']');
        w.awaiting_value = false;
    }
    w.end_arr();
    w.kv_num("textHeight", text_height);
    w.end_obj();
}

fn write_lwpolyline(w: &mut W, x: &LwPolyline) {
    w.begin_obj();
    w.kv_str("type", "LWPOLYLINE");
    write_common(w, &x.common);
    w.kv_bool("closed", x.is_closed);
    if x.constant_width != 0.0 {
        w.kv_num("constWidth", x.constant_width);
    }
    if x.elevation != 0.0 {
        w.kv_num("elevation", x.elevation);
    }
    w.begin_arr("vertices");
    for v in &x.vertices {
        w.sep();
        // [x, y, bulge] — bulge 0 = straight segment
        w.out
            .push_str(&format!("[{},{},{}]", num(v.location.x), num(v.location.y), num(v.bulge)));
    }
    w.end_arr();
    w.end_obj();
}

fn write_polyline2d(w: &mut W, x: &Polyline2D) {
    w.begin_obj();
    w.kv_str("type", "POLYLINE2D");
    write_common(w, &x.common);
    w.kv_bool("closed", x.flags.is_closed());
    w.begin_arr("vertices");
    for v in &x.vertices {
        w.sep();
        w.out.push_str(&format!(
            "[{},{},{}]",
            num(v.location.x),
            num(v.location.y),
            num(v.bulge)
        ));
    }
    w.end_arr();
    w.end_obj();
}

fn write_legacy_polyline(w: &mut W, x: &Polyline) {
    w.begin_obj();
    w.kv_str("type", "POLYLINE");
    write_common(w, &x.common);
    w.kv_bool("closed", x.flags.is_closed());
    w.begin_arr("vertices");
    for v in &x.vertices {
        w.sep();
        w.point(&v.location);
    }
    w.end_arr();
    w.end_obj();
}

fn write_spline(w: &mut W, x: &Spline) {
    w.begin_obj();
    w.kv_str("type", "SPLINE");
    write_common(w, &x.common);
    w.kv_int("degree", x.degree as i64);
    w.kv_bool("closed", x.flags.closed);
    if !x.knots.is_empty() {
        w.begin_arr("knots");
        for k in &x.knots {
            w.sep();
            w.out.push_str(&num(*k));
        }
        w.end_arr();
    }
    if !x.control_points.is_empty() {
        w.begin_arr("controlPoints");
        for p in &x.control_points {
            w.sep();
            w.point(p);
        }
        w.end_arr();
    }
    if !x.weights.is_empty() {
        w.begin_arr("weights");
        for k in &x.weights {
            w.sep();
            w.out.push_str(&num(*k));
        }
        w.end_arr();
    }
    if !x.fit_points.is_empty() {
        w.begin_arr("fitPoints");
        for p in &x.fit_points {
            w.sep();
            w.point(p);
        }
        w.end_arr();
    }
    w.end_obj();
}

fn write_text(w: &mut W, x: &Text) {
    w.begin_obj();
    w.kv_str("type", "TEXT");
    write_common(w, &x.common);
    w.kv_str("value", &x.value);
    w.kv_point("position", &x.insertion_point);
    if let Some(a) = &x.alignment_point {
        w.kv_point("alignPoint", a);
    }
    w.kv_num("height", x.height);
    w.kv_num("rotation", x.rotation);
    if x.width_factor != 0.0 && (x.width_factor - 1.0).abs() > f64::EPSILON {
        w.kv_num("widthFactor", x.width_factor);
    }
    if x.oblique_angle != 0.0 {
        w.kv_num("oblique", x.oblique_angle);
    }
    if !x.style.is_empty() && x.style != "Standard" {
        w.kv_str("style", &x.style);
    }
    let ha = halign_code(&x.horizontal_alignment);
    let va = valign_code(&x.vertical_alignment);
    if ha != 0 || va != 0 {
        w.kv_int("halign", ha);
        w.kv_int("valign", va);
    }
    if x.generation_flags & 0x6 != 0 {
        w.kv_int("genFlags", x.generation_flags as i64);
    }
    w.end_obj();
}

fn write_mtext(w: &mut W, x: &MText) {
    w.begin_obj();
    w.kv_str("type", "MTEXT");
    write_common(w, &x.common);
    w.kv_str("value", &x.value);
    w.kv_point("position", &x.insertion_point);
    w.kv_num("height", x.height);
    if x.rectangle_width != 0.0 {
        w.kv_num("rectWidth", x.rectangle_width);
    }
    if let Some(h) = x.rectangle_height {
        if h != 0.0 {
            w.kv_num("rectHeight", h);
        }
    }
    w.kv_num("rotation", x.rotation);
    if !x.style.is_empty() && x.style != "Standard" {
        w.kv_str("style", &x.style);
    }
    let att = x.attachment_point as i64;
    if att != 0 {
        w.kv_int("attachment", att);
    }
    if x.line_spacing_factor != 0.0 {
        w.kv_num("lineSpacing", x.line_spacing_factor);
    }
    w.end_obj();
}

fn write_insert(w: &mut W, x: &acadrust::entities::Insert) {
    w.begin_obj();
    w.kv_str("type", "INSERT");
    write_common(w, &x.common);
    w.kv_str("block", &x.block_name);
    w.kv_point("position", &x.insert_point);
    w.kv_num("xScale", x.x_scale());
    w.kv_num("yScale", x.y_scale());
    w.kv_num("zScale", x.z_scale());
    w.kv_num("rotation", x.rotation);
    if x.column_count > 1 || x.row_count > 1 {
        w.kv_int("colCount", x.column_count as i64);
        w.kv_int("rowCount", x.row_count as i64);
        w.kv_num("colSpacing", x.column_spacing);
        w.kv_num("rowSpacing", x.row_spacing);
    }
    if !x.attributes.is_empty() {
        w.begin_arr("attributes");
        for a in &x.attributes {
            w.begin_obj();
            w.kv_str("tag", &a.tag);
            w.kv_str("value", &a.value);
            w.kv_point("position", &a.insertion_point);
            w.kv_num("height", a.height);
            w.kv_num("rotation", a.rotation);
            w.end_obj();
        }
        w.end_arr();
    }
    w.end_obj();
}

// --------------------------------------------------------------- dimension

#[allow(unreachable_patterns)]
fn dim_type_name(t: acadrust::entities::DimensionType) -> &'static str {
    use acadrust::entities::DimensionType as T;
    match t {
        T::Linear => "linear",
        T::Aligned => "aligned",
        T::Angular => "angular2",
        T::Diameter => "diameter",
        T::Radius => "radius",
        T::Angular3Point => "angular3",
        T::Ordinate => "ordinate",
        T::ArcLength => "arc",
        T::LargeRadial => "largeRadial",
        _ => "linear",
    }
}

fn write_dim_base(w: &mut W, base: &acadrust::entities::dimension::DimensionBase) {
    write_common(w, &base.common);
    w.kv_str("dimType", dim_type_name(base.dimension_type));
    let text = base.user_text.clone().unwrap_or_else(|| base.text.clone());
    if !text.is_empty() {
        w.kv_str("userText", &text);
    }
    if !base.style_name.is_empty() {
        w.kv_str("style", &base.style_name);
    }
    if !base.block_name.is_empty() {
        w.kv_str("block", &base.block_name);
    }
    w.kv_num("measurement", base.actual_measurement);
    w.kv_point("textMiddle", &base.text_middle_point);
    w.kv_num("textRotation", base.text_rotation);
    w.kv_int("attachment", base.attachment_point as i64);
}

#[allow(unreachable_patterns)]
fn write_dimension(w: &mut W, d: &acadrust::entities::Dimension) {
    use acadrust::entities::Dimension as D;
    w.begin_obj();
    w.kv_str("type", "DIMENSION");
    match d {
        D::Aligned(x) => {
            write_dim_base(w, &x.base);
            w.kv_point("firstPoint", &x.first_point);
            w.kv_point("secondPoint", &x.second_point);
            w.kv_point("defPoint", &x.definition_point);
        }
        D::Linear(x) => {
            write_dim_base(w, &x.base);
            w.kv_point("firstPoint", &x.first_point);
            w.kv_point("secondPoint", &x.second_point);
            w.kv_point("defPoint", &x.definition_point);
            w.kv_num("rotation", x.rotation);
            w.kv_num("extLineRotation", x.ext_line_rotation);
        }
        D::Radius(x) => {
            write_dim_base(w, &x.base);
            w.kv_point("defPoint", &x.definition_point);
            w.kv_point("center", &x.angle_vertex);
            w.kv_num("leaderLength", x.leader_length);
        }
        D::Diameter(x) => {
            write_dim_base(w, &x.base);
            w.kv_point("defPoint", &x.definition_point);
            w.kv_point("center", &x.angle_vertex);
            w.kv_num("leaderLength", x.leader_length);
        }
        D::Angular2Ln(x) => {
            write_dim_base(w, &x.base);
            w.kv_point("dimensionArc", &x.dimension_arc);
            w.kv_point("firstLineStart", &x.first_point);
            w.kv_point("firstLineEnd", &x.second_point);
            w.kv_point("secondLineStart", &x.angle_vertex);
            w.kv_point("defPoint", &x.definition_point);
        }
        D::Angular3Pt(x) => {
            write_dim_base(w, &x.base);
            w.kv_point("arcLocation", &x.definition_point);
            w.kv_point("firstPoint", &x.first_point);
            w.kv_point("secondPoint", &x.second_point);
            w.kv_point("angleVertex", &x.angle_vertex);
        }
        D::Ordinate(x) => {
            write_dim_base(w, &x.base);
            w.kv_point("featureLocation", &x.feature_location);
            w.kv_point("leaderEndpoint", &x.leader_endpoint);
            w.kv_bool("ordinateX", x.is_ordinate_type_x);
        }
        D::Arc(x) => {
            write_dim_base(w, &x.base);
            w.kv_point("center", &x.center_point);
            w.kv_point("firstExtensionPoint", &x.first_extension_point);
            w.kv_point("secondExtensionPoint", &x.second_extension_point);
            w.kv_point("defPoint", &x.definition_point);
            w.kv_bool("isPartial", x.is_partial);
            if x.is_partial {
                w.kv_num("arcStart", x.arc_start_parameter);
                w.kv_num("arcEnd", x.arc_end_parameter);
            }
            if x.has_leader {
                w.kv_bool("hasLeader", true);
                w.kv_point("leaderPoint", &x.first_leader_point);
            }
        }
        D::LargeRadial(x) => {
            write_dim_base(w, &x.base);
            w.kv_point("defPoint", &x.definition_point);
            w.kv_point("chordPoint", &x.chord_point);
            w.kv_point("overrideCenter", &x.override_center);
            w.kv_point("jogPoint", &x.jog_point);
            w.kv_num("jogAngle", x.jog_angle);
        }
        _ => {}
    }
    w.end_obj();
}

// ------------------------------------------------------------------- hatch

fn write_hatch(w: &mut W, x: &Hatch) {
    w.begin_obj();
    w.kv_str("type", "HATCH");
    write_common(w, &x.common);
    w.kv_bool("isSolid", x.is_solid);
    w.kv_str("patternName", &x.pattern.name);
    w.kv_int("patternType", x.pattern_type as i64);
    w.kv_num("patternAngle", x.pattern_angle);
    w.kv_num("patternScale", x.pattern_scale);
    w.kv_bool("isDouble", x.is_double);
    w.kv_int("style", x.style as i64);
    w.kv_num("elevation", x.elevation);
    w.begin_arr("paths");
    for p in &x.paths {
        write_boundary_path(w, p);
    }
    w.end_arr();
    if x.gradient_color.enabled {
        let g = &x.gradient_color;
        w.key("gradient");
        w.begin_obj();
        w.kv_str("name", &g.name);
        w.kv_num("angle", g.angle);
        w.kv_num("shift", g.shift);
        w.kv_bool("single", g.is_single_color);
        w.kv_num("tint", g.color_tint);
        w.begin_arr("colors");
        for ce in &g.colors {
            w.begin_obj();
            w.kv_num("value", ce.value);
            w.key("color");
            color_json(w, &ce.color);
            w.end_obj();
        }
        w.end_arr();
        w.end_obj();
    }
    if !x.pattern.lines.is_empty() {
        w.begin_arr("patternLines");
        for l in &x.pattern.lines {
            write_pattern_line(w, l);
        }
        w.end_arr();
    }
    w.end_obj();
}

fn write_boundary_path(w: &mut W, p: &BoundaryPath) {
    w.begin_obj();
    w.kv_int("flags", p.flags.bits() as i64);
    w.begin_arr("edges");
    for e in &p.edges {
        w.begin_obj();
        #[allow(unreachable_patterns)]
        match e {
            BoundaryEdge::Line(x) => {
                w.kv_str("e", "line");
                w.key("s");
                w.point2(x.start.x, x.start.y);
                w.key("v");
                w.point2(x.end.x, x.end.y);
            }
            BoundaryEdge::CircularArc(x) => {
                w.kv_str("e", "arc");
                w.key("c");
                w.point2(x.center.x, x.center.y);
                w.kv_num("r", x.radius);
                w.kv_num("sa", x.start_angle);
                w.kv_num("ea", x.end_angle);
                w.kv_bool("ccw", x.counter_clockwise);
            }
            BoundaryEdge::EllipticArc(x) => {
                w.kv_str("e", "ellipse");
                w.key("c");
                w.point2(x.center.x, x.center.y);
                w.key("maj");
                w.point2(x.major_axis_endpoint.x, x.major_axis_endpoint.y);
                w.kv_num("ratio", x.minor_axis_ratio);
                w.kv_num("sa", x.start_angle);
                w.kv_num("ea", x.end_angle);
                w.kv_bool("ccw", x.counter_clockwise);
            }
            BoundaryEdge::Spline(x) => {
                w.kv_str("e", "spline");
                w.kv_int("degree", x.degree as i64);
                w.kv_bool("rational", x.rational);
                w.kv_bool("periodic", x.periodic);
                if !x.knots.is_empty() {
                    w.begin_arr("knots");
                    for k in &x.knots {
                        w.sep();
                        w.out.push_str(&num(*k));
                    }
                    w.end_arr();
                }
                if !x.control_points.is_empty() {
                    w.begin_arr("ctrl");
                    for p in &x.control_points {
                        w.sep();
                        w.point2(p.x, p.y);
                    }
                    w.end_arr();
                }
                if !x.fit_points.is_empty() {
                    w.begin_arr("fit");
                    vertex2_list(w, &x.fit_points);
                    w.end_arr();
                }
            }
            BoundaryEdge::Polyline(x) => {
                w.kv_str("e", "poly");
                w.kv_bool("closed", x.is_closed);
                w.begin_arr("pts");
                for p in &x.vertices {
                    w.sep();
                    w.point2(p.x, p.y);
                }
                w.end_arr();
                if x.vertices.iter().any(|v| v.z != 0.0) {
                    w.begin_arr("bulges");
                    for p in &x.vertices {
                        w.sep();
                        w.out.push_str(&num(p.z));
                    }
                    w.end_arr();
                }
            }
            _ => {
                w.kv_str("e", "unknown");
            }
        }
        w.end_obj();
    }
    w.end_arr();
    w.end_obj();
}

fn write_pattern_line(w: &mut W, l: &HatchPatternLine) {
    w.begin_obj();
    w.kv_num("angle", l.angle);
    w.key("base");
    w.point2(l.base_point.x, l.base_point.y);
    w.key("offset");
    w.point2(l.offset.x, l.offset.y);
    w.begin_arr("dashes");
    for d in &l.dash_lengths {
        w.sep();
        w.out.push_str(&num(*d));
    }
    w.end_arr();
    w.end_obj();
}

// ------------------------------------------------------------------ tables

fn write_layer(w: &mut W, l: &Layer) {
    w.begin_obj();
    w.kv_str("name", &l.name);
    w.key("color");
    color_json(w, &l.color);
    if !l.line_type.is_empty() && l.line_type != "ByLayer" {
        w.kv_str("lineType", &l.line_type);
    }
    line_weight_json(w, &l.line_weight);
    w.kv_bool("isPlottable", l.is_plottable);
    if l.flags.frozen {
        w.kv_bool("frozen", true);
    }
    if l.flags.off {
        w.kv_bool("off", true);
    }
    if l.flags.locked {
        w.kv_bool("locked", true);
    }
    transparency_json(w, &l.transparency);
    w.end_obj();
}

fn write_linetype(w: &mut W, lt: &LineType) {
    w.begin_obj();
    w.kv_str("name", &lt.name);
    if !lt.description.is_empty() {
        w.kv_str("description", &lt.description);
    }
    w.kv_num("patternLength", lt.pattern_length);
    w.begin_arr("elements");
    for el in &lt.elements {
        w.begin_obj();
        w.kv_num("length", el.length);
        w.end_obj();
    }
    w.end_arr();
    w.end_obj();
}

fn write_text_style(w: &mut W, s: &TextStyle) {
    w.begin_obj();
    w.kv_str("name", &s.name);
    w.kv_num("height", s.height);
    w.kv_num("widthFactor", s.width_factor);
    w.kv_num("oblique", s.oblique_angle);
    if !s.font_file.is_empty() {
        w.kv_str("fontFile", &s.font_file);
    }
    if !s.big_font_file.is_empty() {
        w.kv_str("bigFontFile", &s.big_font_file);
    }
    if !s.true_type_font.is_empty() {
        w.kv_str("trueTypeFont", &s.true_type_font);
    }
    if s.flags.backward {
        w.kv_bool("backwards", true);
    }
    if s.flags.upside_down {
        w.kv_bool("upsideDown", true);
    }
    w.end_obj();
}

fn write_dim_style(w: &mut W, s: &DimStyle) {
    w.begin_obj();
    w.kv_str("name", &s.name);
    w.kv_int("dimclrd", s.dimclrd as i64);
    w.kv_int("dimclre", s.dimclre as i64);
    w.kv_num("dimgap", s.dimgap);
    w.kv_num("dimexo", s.dimexo);
    w.kv_num("dimexe", s.dimexe);
    w.kv_num("dimasz", s.dimasz);
    w.kv_num("dimtsz", s.dimtsz);
    w.kv_num("dimtxt", s.dimtxt);
    w.kv_int("dimjust", s.dimjust as i64);
    w.kv_int("dimtad", s.dimtad as i64);
    w.kv_bool("dimtih", s.dimtih);
    w.kv_bool("dimtoh", s.dimtoh);
    w.kv_num("dimscale", s.dimscale);
    w.kv_num("dimlfac", s.dimlfac);
    w.kv_int("dimdec", s.dimdec as i64);
    if !s.dimtxsty.is_empty() {
        w.kv_str("dimtxsty", &s.dimtxsty);
    }
    w.kv_bool("dimtofl", s.dimtofl);
    w.kv_int("dimatfit", s.dimatfit as i64);
    if !s.dimpost.is_empty() {
        w.kv_str("dimpost", &s.dimpost);
    }
    if !s.dimapost.is_empty() {
        w.kv_str("dimapost", &s.dimapost);
    }
    w.end_obj();
}

fn write_block_record(w: &mut W, b: &BlockRecord) {
    w.begin_obj();
    w.kv_str("name", &b.name);
    w.kv_str("blockHandle", &format!("{:x}", b.block_entity_handle.value()));
    w.begin_arr("entityHandles");
    for h in &b.entity_handles {
        w.sep();
        w.out.push_str(&format!("\"{:x}\"", h.value()));
    }
    w.end_arr();
    w.end_obj();
}

// ------------------------------------------------------------------ header

fn write_header(w: &mut W, h: &HeaderVariables) {
    w.begin_obj();
    w.kv_num("ltscale", h.linetype_scale);
    w.kv_num("dimscale", h.dim_scale);
    w.kv_int("insunits", h.insertion_units as i64);
    w.kv_point("extmin", &h.model_space_extents_min);
    w.kv_point("extmax", &h.model_space_extents_max);
    w.kv_point("psExtmin", &h.paper_space_extents_min);
    w.kv_point("psExtmax", &h.paper_space_extents_max);
    w.end_obj();
}

// ---------------------------------------------------------------- document

/// Everything a document carries except the model-space entity list: version, header,
/// saved view, MLINE styles, the UCS, named views and the tables. Leaves the JSON object
/// open, so a caller can append the entity list (or just its count) and close it.
fn write_document_head(w: &mut W, doc: &CadDocument) {
    w.begin_obj();
    w.kv_str("version", doc.version.as_str());

    w.key("header");
    write_header(w, &doc.header);

    // Saved model view (active viewport): what the native app shows when the file is opened.
    if let Some(vp) = doc.vports.iter().find(|v| v.name.eq_ignore_ascii_case("*Active")) {
        w.key("savedView");
        w.begin_obj();
        w.key("center");
        w.point2(vp.view_center.x, vp.view_center.y);
        w.awaiting_value = false;
        w.kv_num("height", vp.view_height);
        w.kv_num("twist", vp.view_twist);
        w.kv_point("dir", &vp.view_direction);
        w.end_obj();
    }

    // MLINE styles: the parallel-line offsets an MLINE needs to be drawn as more than its centre path.
    w.begin_arr("mlineStyles");
    for (h, o) in doc.objects.iter() {
        if let acadrust::objects::ObjectType::MLineStyle(st) = o {
            w.begin_obj(); // begin_obj writes the separator itself
            w.kv_str("handle", &format!("{:x}", h.value()));
            w.kv_str("name", &st.name);
            w.kv_bool("fill", st.flags.fill_on);
            w.kv_bool("startCap", st.flags.start_square_cap);
            w.kv_bool("endCap", st.flags.end_square_cap);
            w.begin_arr("offsets");
            for el in &st.elements {
                w.sep();
                w.raw(&num(el.offset));
            }
            w.end_arr();
            w.end_obj();
        }
    }
    w.end_arr();

    // The drawing's own UCS (what the UCS icon and typed coordinates use). The model-space
    // set is what AutoCAD restores on open; the paper-space set rides along for layouts.
    {
        let h = &doc.header;
        // A DWG keeps its named UCSs in the UCS table, not in the header's
        // $UCSNAME, so the active UCS arrives from a DWG with its geometry and
        // no name: the drawing reopens as "(unnamed)" although it was saved as
        // a named UCS. Name it after the table entry it matches.
        let ucs_name = |name: &str,
                        origin: &acadrust::types::Vector3,
                        x: &acadrust::types::Vector3,
                        y: &acadrust::types::Vector3|
         -> String {
            if !name.is_empty() {
                return name.to_string();
            }
            let near = |a: &acadrust::types::Vector3, b: &acadrust::types::Vector3| {
                (a.x - b.x).abs() < 1e-6 && (a.y - b.y).abs() < 1e-6 && (a.z - b.z).abs() < 1e-6
            };
            doc.ucss
                .iter()
                .find(|u| near(&u.origin, origin) && near(&u.x_axis, x) && near(&u.y_axis, y))
                .map(|u| u.name.clone())
                .unwrap_or_default()
        };
        w.key("ucs");
        w.begin_obj();
        w.kv_str(
            "name",
            &ucs_name(
                &h.model_space_ucs_name,
                &h.model_space_ucs_origin,
                &h.model_space_ucs_x_axis,
                &h.model_space_ucs_y_axis,
            ),
        );
        w.kv_point("origin", &h.model_space_ucs_origin);
        w.kv_point("xAxis", &h.model_space_ucs_x_axis);
        w.kv_point("yAxis", &h.model_space_ucs_y_axis);
        w.kv_str(
            "paperName",
            &ucs_name(
                &h.paper_space_ucs_name,
                &h.paper_space_ucs_origin,
                &h.paper_space_ucs_x_axis,
                &h.paper_space_ucs_y_axis,
            ),
        );
        w.kv_point("paperOrigin", &h.paper_space_ucs_origin);
        w.kv_point("paperXAxis", &h.paper_space_ucs_x_axis);
        w.kv_point("paperYAxis", &h.paper_space_ucs_y_axis);
        w.end_obj();
    }

    // Named views (the VIEW table): what the drawing offers in its own View Manager.
    w.begin_arr("views");
    for v in doc.views.iter() {
        w.begin_obj();
        w.kv_str("name", &v.name);
        w.kv_point("center", &v.center);
        w.kv_num("height", v.height);
        w.kv_num("width", v.width);
        w.kv_point("direction", &v.direction);
        w.kv_point("target", &v.target);
        w.kv_num("twist", v.twist_angle);
        w.kv_bool("perspective", v.perspective);
        w.end_obj();
    }
    w.end_arr();

    // Layouts (the LAYOUT objects): the tab names the drawing was saved with.
    // A paper-space block record only carries *Paper_Space0, so without this the
    // viewer can only invent "Paper Space 0" for a sheet the drawing calls
    // "SHEET-A" — the state the file was last saved in is then lost on open.
    // `blockRecord` is the block record's own name, resolved here so the caller
    // can match a layout to the paper-space block it owns without a handle join.
    w.begin_arr("layouts");
    for (_, o) in doc.objects.iter() {
        if let acadrust::objects::ObjectType::Layout(l) = o {
            let block = doc
                .block_records
                .iter()
                .find(|b| b.handle == l.block_record)
                .map(|b| b.name.clone())
                .unwrap_or_default();
            w.begin_obj();
            w.kv_str("name", &l.name);
            w.kv_int("tabOrder", l.tab_order as i64);
            w.kv_str("blockRecord", &block);
            w.end_obj();
        }
    }
    w.end_arr();

    w.begin_arr("layers");
    for l in doc.layers.iter() {
        write_layer(w, l);
    }
    w.end_arr();

    w.begin_arr("linetypes");
    for lt in doc.line_types.iter() {
        write_linetype(w, lt);
    }
    w.end_arr();

    w.begin_arr("textStyles");
    for s in doc.text_styles.iter() {
        write_text_style(w, s);
    }
    w.end_arr();

    w.begin_arr("dimStyles");
    for s in doc.dim_styles.iter() {
        write_dim_style(w, s);
    }
    w.end_arr();

    w.begin_arr("blockRecords");
    for b in doc.block_records.iter() {
        write_block_record(w, b);
    }
    w.end_arr();

}

/// Serialize a whole document. Returns the JSON body for `"document": …`.
pub fn document_json(doc: &CadDocument) -> String {
    let mut w = W::new(1 << 20);
    for l in doc.layers.iter() {
        w.layer_names.insert(l.handle.value(), l.name.clone());
    }
    write_document_head(&mut w, doc);
    w.begin_arr("entities");
    for e in doc.entities() {
        write_entity(&mut w, e);
    }
    w.end_arr();
    w.end_obj();
    w.out
}

/// The document without its entity list, plus how many entities it holds. This is the
/// streaming reader's first answer: everything the viewer needs to set up layers, blocks
/// and styles before the first slice of geometry arrives.
pub fn document_meta_json(doc: &CadDocument) -> String {
    let mut w = W::new(1 << 16);
    write_document_head(&mut w, doc);
    w.kv_int("entityCount", doc.entities().count() as i64);
    w.end_obj();
    w.out
}

/// One slice of the model-space entity list. The streaming reader asks for these in
/// order, so a large drawing never becomes one JSON string holding every entity.
pub fn entities_batch_json(doc: &CadDocument, start: usize, count: usize) -> String {
    let mut w = W::new(1 << 16);
    for l in doc.layers.iter() {
        w.layer_names.insert(l.handle.value(), l.name.clone());
    }
    w.begin_obj();
    w.kv_bool("ok", true);
    w.kv_int("start", start as i64);
    w.begin_arr("entities");
    let mut written = 0usize;
    for e in doc.entities().skip(start).take(count) {
        write_entity(&mut w, e);
        written += 1;
    }
    w.end_arr();
    w.kv_int("count", written as i64);
    w.end_obj();
    w.out
}

/// Serialize the read statistics footer.
pub fn stats_json(stats: &acadrust::io::read::ReadStats) -> String {
    let mut w = W::new(512);
    w.begin_obj();
    w.kv_str("sourceVersion", &stats.source_version);
    w.kv_bool("recoveryMode", stats.recovery_mode);
    w.kv_bool("streamCompleted", stats.stream_completed);
    w.kv_int("sourceSections", stats.source_sections as i64);
    w.kv_int("sourceRecords", stats.source_records as i64);
    w.kv_int("decodedRecords", stats.decoded_source_records as i64);
    w.kv_int("skippedRecords", stats.skipped_source_records as i64);
    w.kv_int("entities", stats.output_entities as i64);
    w.kv_int("objects", stats.output_objects as i64);
    w.kv_int("tableRecords", stats.output_table_records as i64);
    w.kv_int("recoveredErrors", stats.recovered_errors as i64);
    w.end_obj();
    w.out
}
