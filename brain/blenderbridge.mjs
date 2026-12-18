// The Python file Engine puts in Blender's startup scripts folder (blender.mjs installs it). Blender runs every file
// there when it starts, so from then on Blender listens on 127.0.0.1 (one of PORTS) for Engine. Each request carries
// Engine's key, and its code runs on Blender's main thread (a timer), inside the 3D view's context, as one undo step.
// The code gets a cut-down Python: no open/exec/eval, and imports only from BLENDER_MODULES (safety.mjs checks the
// same before sending). Kept as a string so the bundle carries it; BRIDGE_VERSION goes up with every change, and
// Engine rewrites the file (a running Blender picks it up when it starts again).
import { BLENDER_MODULES } from './safety.mjs';

export const BRIDGE_VERSION = 1;
export const PORTS = [9877, 9878, 9879, 9880, 9881];
export const BRIDGE_FILE = 'engine_bridge.py';

export const bridgeSource = (key) => `# Engine's bridge for Blender, put here by Engine (the desktop assistant) so it can build models in the scene you
# have open. It listens on 127.0.0.1 only, answers only requests carrying Engine's key, and runs each one on
# Blender's main thread as one undo step (Ctrl+Z takes it back). Delete this file to remove it.
import bpy, bmesh, mathutils, math, random, json, socket, threading, queue, traceback, io, contextlib, builtins
from mathutils import Vector, Matrix, Euler, Quaternion, Color

BRIDGE_VERSION = ${BRIDGE_VERSION}
KEY = ${JSON.stringify(String(key))}
PORTS = ${JSON.stringify(PORTS)}
ALLOWED = set(${JSON.stringify(BLENDER_MODULES)})
_jobs = queue.Queue()
_state = {"sock": None, "port": None}


def _import(name, globals=None, locals=None, fromlist=(), level=0):
    if level or name.split(".")[0] not in ALLOWED:
        raise ImportError("Engine's Blender code can't import " + str(name))
    return builtins.__import__(name, globals, locals, fromlist, level)


_NO = {"open", "exec", "eval", "compile", "input", "breakpoint", "help", "exit", "quit", "globals", "locals", "vars", "memoryview"}
SAFE_BUILTINS = {k: getattr(builtins, k) for k in dir(builtins) if not k.startswith("__") and k not in _NO}
SAFE_BUILTINS["__import__"] = _import
SAFE_BUILTINS["__build_class__"] = builtins.__build_class__


# ---------- helpers the code can use ----------
def _view3d():
    try:
        for win in bpy.context.window_manager.windows:
            for area in win.screen.areas:
                if area.type == "VIEW_3D":
                    region = next((r for r in area.regions if r.type == "WINDOW"), None)
                    if region:
                        return {"window": win, "screen": win.screen, "area": area, "region": region}
    except Exception:
        pass
    return {}


def collection(name, clear=True):
    """The collection called name, in the scene; clear=True first deletes the objects already in it (so a re-run replaces them)."""
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
    if clear:
        for o in list(col.all_objects):
            bpy.data.objects.remove(o, do_unlink=True)
    sc = bpy.context.scene.collection
    if col.name not in sc.children and col != sc:
        try:
            sc.children.link(col)
        except RuntimeError:
            pass
    return col


def add(name, data=None, collection=None, location=(0, 0, 0), rotation=(0, 0, 0), scale=(1, 1, 1), parent=None):
    """A new object (data: a mesh, curve, light, camera… or None for an empty) linked to collection (default the scene's). rotation in degrees."""
    ob = bpy.data.objects.new(name, data)
    (collection or bpy.context.scene.collection).objects.link(ob)
    ob.location = location
    ob.rotation_euler = [math.radians(a) for a in rotation]
    ob.scale = scale
    if parent is not None:
        ob.parent = parent
    return ob


def mesh(name, verts, faces=(), edges=()):
    """A mesh from vertex coordinates and faces (tuples of vertex indices)."""
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], list(edges), [tuple(f) for f in faces])
    me.validate()
    me.update()
    return me


def bm_mesh(bm, name, free=True):
    """A finished bmesh → a new mesh (normals made consistent)."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    if free:
        bm.free()
    me.update()
    return me


_ALIASES = {"emission": "Emission Color", "emission_strength": "Emission Strength", "alpha": "Alpha", "transmission": "Transmission Weight",
            "coat": "Coat Weight", "coat_roughness": "Coat Roughness", "subsurface": "Subsurface Weight", "ior": "IOR",
            "specular": "Specular IOR Level", "sheen": "Sheen Weight", "anisotropic": "Anisotropic", "normal": "Normal"}


def principled(mat):
    """The material's Principled BSDF node (made and wired to the output when missing)."""
    if hasattr(mat, "use_nodes") and not mat.use_nodes:
        mat.use_nodes = True
    nt = mat.node_tree
    b = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if b is None:
        b = nt.nodes.new("ShaderNodeBsdfPrincipled")
        out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None) or nt.nodes.new("ShaderNodeOutputMaterial")
        nt.links.new(b.outputs["BSDF"], out.inputs["Surface"])
    return b


def material(name, color=(0.8, 0.8, 0.8), metallic=0.0, roughness=0.5, **inputs):
    """A Principled material (made or updated): color RGB 0-1; extra inputs by socket name or emission, emission_strength, alpha, transmission, coat, subsurface, ior, specular, sheen."""
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    b = principled(m)
    vals = {"Base Color": color, "Metallic": metallic, "Roughness": roughness}
    for k, v in inputs.items():
        vals[_ALIASES.get(k, k)] = v
    for k, v in vals.items():
        s = b.inputs.get(k)
        if s is None:
            print("note: this Blender's Principled BSDF has no input", repr(k))
            continue
        if s.type == "RGBA" and len(v) == 3:
            v = (v[0], v[1], v[2], 1.0)
        s.default_value = v
    c = vals["Base Color"]
    m.diffuse_color = (c[0], c[1], c[2], 1.0)
    m.metallic = metallic
    m.roughness = roughness
    return m


def assign(ob, mat, slot=None):
    """Puts mat on the object: slot None replaces the first slot (or adds one), an index sets that slot."""
    mats = ob.data.materials
    if slot is None:
        if len(mats):
            mats[0] = mat
        else:
            mats.append(mat)
    else:
        while len(mats) <= slot:
            mats.append(None)
        mats[slot] = mat
    return mat


def smooth(ob, angle=None):
    """Smooth shading; angle (degrees) keeps edges sharper than it hard."""
    me = ob.data
    if hasattr(me, "shade_smooth"):
        me.shade_smooth()
    else:
        for p in me.polygons:
            p.use_smooth = True
    if angle is not None and hasattr(me, "set_sharp_from_angle"):
        me.set_sharp_from_angle(angle=math.radians(angle))
    return ob


def modifier(ob, kind, name=None, **props):
    """ob.modifiers.new with its settings in one call: modifier(ob, "BEVEL", width=0.02, segments=3)."""
    m = ob.modifiers.new(name or kind.title(), kind)
    for k, v in props.items():
        setattr(m, k, v)
    return m


def apply_modifiers(ob):
    """Bakes the object's modifiers into its mesh (no operators, works in any mode)."""
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    old = ob.data
    ob.modifiers.clear()
    ob.data = me
    if old.users == 0:
        bpy.data.meshes.remove(old)
    return ob


def _sock(socks, name, kind):
    for s in socks:
        if s.name == name and (kind is None or s.type == kind) and getattr(s, "enabled", True):
            return s
    for s in socks:
        if s.name == name and (kind is None or s.type == kind):
            return s
    raise KeyError("no socket " + repr(name) + (" of type " + kind if kind else "") + "; there are " + repr([(s.name, s.type) for s in socks]))


def inp(node, name, kind=None):
    """The node's input socket by name (and type: VALUE, VECTOR, RGBA, INT, BOOLEAN, GEOMETRY…), skipping hidden ones."""
    return _sock(node.inputs, name, kind)


def out(node, name, kind=None):
    """The node's output socket by name (and type), skipping hidden ones."""
    return _sock(node.outputs, name, kind)


def look_at(ob, target):
    """Points ob (a camera or light) at target (an object) with a Track To constraint."""
    c = ob.constraints.get("Engine look") or ob.constraints.new("TRACK_TO")
    c.name = "Engine look"
    c.target = target
    c.track_axis = "TRACK_NEGATIVE_Z"
    c.up_axis = "UP_Y"
    return c


def set_engine(name="EEVEE"):
    """Render engine by plain name: EEVEE, CYCLES or WORKBENCH, whatever this Blender calls it."""
    r = bpy.context.scene.render
    for eng in {"EEVEE": ["BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"], "CYCLES": ["CYCLES"], "WORKBENCH": ["BLENDER_WORKBENCH"]}.get(name.upper(), [name]):
        try:
            r.engine = eng
            return eng
        except TypeError:
            continue
    return r.engine


def viewport(shading="MATERIAL"):
    """The 3D view's shading: SOLID, MATERIAL (material preview), RENDERED or WIREFRAME."""
    v = _view3d()
    if v:
        v["area"].spaces.active.shading.type = shading


def frame(objects=None):
    """Zooms the 3D view to the objects (default everything)."""
    v = _view3d()
    if not v:
        return
    with bpy.context.temp_override(**v):
        if objects:
            for o in bpy.context.view_layer.objects:
                o.select_set(False)
            for o in objects:
                o.select_set(True)
            bpy.context.view_layer.objects.active = objects[0]
            bpy.ops.view3d.view_selected()
        else:
            bpy.ops.view3d.view_all(center=False)


def clear_scene():
    """Deletes every object in the scene and the data nothing uses any more."""
    for o in list(bpy.context.scene.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    try:
        bpy.data.orphans_purge(do_local_ids=True, do_linked_ids=False, do_recursive=True)
    except Exception:
        pass


def _r(v, n=3):
    return [round(float(x), n) for x in v]


def summary(limit=150):
    """The scene as a dict: file, mode, engine, units, and each object's type, place, size, modifiers and materials."""
    sc = bpy.context.scene
    obs = []
    for o in list(sc.objects)[:limit]:
        e = {"name": o.name, "type": o.type, "loc": _r(o.location), "rot_deg": _r([math.degrees(a) for a in o.rotation_euler], 1),
             "scale": _r(o.scale), "dims": _r(o.dimensions)}
        if o.parent:
            e["parent"] = o.parent.name
        if o.type == "MESH":
            e["verts"] = len(o.data.vertices)
            e["faces"] = len(o.data.polygons)
        if o.modifiers:
            e["modifiers"] = [m.type + ":" + m.name for m in o.modifiers]
        mats = [s.material.name for s in o.material_slots if s.material]
        if mats:
            e["materials"] = mats
        cols = [c.name for c in o.users_collection]
        if cols:
            e["collections"] = cols
        if o.hide_get() if hasattr(o, "hide_get") else False:
            e["hidden"] = True
        obs.append(e)
    act = bpy.context.view_layer.objects.active
    return {"blender": bpy.app.version_string, "file": bpy.data.filepath or "(unsaved)", "dirty": bpy.data.is_dirty,
            "mode": bpy.context.mode, "engine": sc.render.engine, "units": sc.unit_settings.system, "frame": sc.frame_current,
            "active": act.name if act else None, "selected": [o.name for o in bpy.context.selected_objects][:30] if hasattr(bpy.context, "selected_objects") else [],
            "objects": obs, "object_count": len(sc.objects), "materials": [m.name for m in bpy.data.materials][:80],
            "collections": [c.name for c in bpy.data.collections][:60]}


HELPERS = {f.__name__: f for f in [collection, add, mesh, bm_mesh, principled, material, assign, smooth, modifier, apply_modifiers, inp, out, look_at,
                                    set_engine, viewport, frame, clear_scene, summary]}


# ---------- running a request ----------
def _object_mode(v):
    if bpy.context.mode == "OBJECT":
        return ""
    was = bpy.context.mode
    try:
        with bpy.context.temp_override(**v):
            bpy.ops.object.mode_set(mode="OBJECT")
        return "Blender was in " + was + " mode; switched to Object mode first. "
    except Exception:
        return ""


def _run(code):
    out = io.StringIO()
    ns = {"__name__": "engine_run", "__builtins__": SAFE_BUILTINS, "bpy": bpy, "bmesh": bmesh, "mathutils": mathutils, "math": math,
          "random": random, "Vector": Vector, "Matrix": Matrix, "Euler": Euler, "Quaternion": Quaternion, "Color": Color,
          "C": bpy.context, "D": bpy.data}
    ns.update(HELPERS)
    v = _view3d()
    note = _object_mode(v)
    before = set(o.name for o in bpy.data.objects)
    ok, err = True, None
    try:
        with contextlib.redirect_stdout(out), bpy.context.temp_override(**v):
            exec(compile(code, "<engine>", "exec"), ns)
    except Exception as e:
        ok = False
        lines = code.split("\\n")
        tb = traceback.extract_tb(e.__traceback__)
        at = [f for f in tb if f.filename == "<engine>"]
        where = ""
        if at:
            n = at[-1].lineno
            if n and 0 < n <= len(lines):
                where = "\\nAt line " + str(n) + ": " + lines[n - 1].strip()
        err = "".join(traceback.format_exception_only(type(e), e)).strip() + where
    after = set(o.name for o in bpy.data.objects)
    try:
        with bpy.context.temp_override(**v):
            bpy.ops.ed.undo_push(message="Engine")
    except Exception:
        pass
    try:
        for win in bpy.context.window_manager.windows:
            for area in win.screen.areas:
                area.tag_redraw()
    except Exception:
        pass
    r = {"ok": ok, "note": note, "output": out.getvalue()[-8000:], "added": sorted(after - before)[:80], "removed": sorted(before - after)[:80]}
    if err:
        r["error"] = err
    if "result" in ns:
        try:
            r["result"] = json.loads(json.dumps(ns["result"], default=str))
        except Exception:
            r["result"] = repr(ns["result"])[:4000]
    return r


def _handle(req):
    op = req.get("op")
    if op == "ping":
        return {"ok": True, "bridge": BRIDGE_VERSION, "blender": bpy.app.version_string, "file": bpy.data.filepath or "(unsaved)", "port": _state["port"]}
    if op == "scene":
        return {"ok": True, "scene": summary(int(req.get("limit") or 150))}
    if op == "run":
        return _run(str(req.get("code") or ""))
    return {"ok": False, "error": "unknown op " + str(op)}


def _tick():
    while True:
        try:
            req, done, box = _jobs.get_nowait()
        except queue.Empty:
            return 0.05
        try:
            box["r"] = _handle(req)
        except Exception:
            box["r"] = {"ok": False, "error": traceback.format_exc(limit=4)}
        done.set()


def _client(conn):
    try:
        f = conn.makefile("rwb")
        for line in f:
            if len(line) > 4_000_000:
                break
            try:
                req = json.loads(line)
            except Exception:
                break
            if not isinstance(req, dict) or req.get("key") != KEY:
                f.write(b'{"ok": false, "error": "wrong key"}\\n')
                f.flush()
                break
            done, box = threading.Event(), {}
            _jobs.put((req, done, box))
            if not done.wait(300):
                box["r"] = {"ok": False, "error": "Blender was busy for 5 minutes"}
            f.write((json.dumps(box["r"], default=str) + "\\n").encode())
            f.flush()
    except Exception:
        pass
    finally:
        try:
            conn.close()
        except Exception:
            pass


def _serve(srv):
    while _state["sock"] is srv:
        try:
            conn, _ = srv.accept()
        except Exception:
            break
        threading.Thread(target=_client, args=(conn,), daemon=True).start()


def register():
    if _state["sock"] is not None:
        return
    for port in PORTS:
        srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            srv.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            srv.bind(("127.0.0.1", port))
        except OSError:
            srv.close()
            continue
        srv.listen(4)
        _state["sock"], _state["port"] = srv, port
        threading.Thread(target=_serve, args=(srv,), daemon=True).start()
        break
    if not bpy.app.timers.is_registered(_tick):
        bpy.app.timers.register(_tick, first_interval=0.2, persistent=True)


def unregister():
    srv, _state["sock"] = _state["sock"], None
    if srv is not None:
        try:
            srv.close()
        except Exception:
            pass
    if bpy.app.timers.is_registered(_tick):
        bpy.app.timers.unregister(_tick)
`;
