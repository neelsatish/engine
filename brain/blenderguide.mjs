// Engine's Blender know-how: what the model reads (blender action guide) before it builds in the user's Blender.
// Written for Blender 4.2 to 5.3 (Dec 2026); the code in it was run against bpy 4.2 and 5.3 (test/blender.test.mjs
// checks the sections are all there). Each section stands alone, so action guide with a topic returns just that one.

const SECTIONS = {
  workflow: `## How to build like an expert
1. Plan before code: list the parts with real sizes in meters (1 Blender unit = 1 m) and where each sits. Look up proportions you aren't sure of in your head first (a dining chair seat is 0.45 m high, table 0.75 m, door 2.0 x 0.9 m, storey 2.7-3 m, person 1.75 m, car 4.5 x 1.8 x 1.45 m with 0.65 m wheels, mug 0.095 m tall and 0.08 m across, phone 0.15 x 0.07 x 0.008 m, sword blade ~0.8 m). Put the model on the ground: its lowest point at z = 0, centered on x = y = 0, front facing -Y.
2. Blockout: one run that places simple shapes for every main part into collection("<Model>"), so the silhouette and proportions are right first. take_screenshot and compare with how the real thing looks.
3. Refine part by part, one run each (under ~150 lines): real shapes with bmesh or modifiers, bevels on every hard edge (nothing real is perfectly sharp), smooth shading where surfaces are curved. Give each part its own collection, or name its objects with a shared prefix, so a re-run replaces only that part.
4. Materials: a material per surface type, with believable roughness and a little variation (noise) for anything not brand new.
5. Present: ground plane or backdrop, lights, camera, viewport("MATERIAL"), frame(). take_screenshot, critique it honestly (proportions, gaps, floating parts, intersections, shading artifacts, flat materials) and fix, at least once.
- Primary, secondary, tertiary detail: get the big forms right before adding panels, bolts, grooves and text.
- Keep counts sane: Subdivision level 2 in the viewport at most, arrays instead of thousands of objects, instances (obj.copy() shares the mesh) for repeats.
- Ask before deleting the user's own objects. clear_scene() only when they asked for a fresh scene; otherwise build next to what's there (check scene first).
- Name everything (objects, meshes, materials) in plain words: "Chair Leg FL", "Wood Oak".
- When the user says "it" or "this", it's usually the active or selected object: action scene shows them.`,

  api: `## The API, Blender 4.2 to 5.3
- Runs are Python 3.11-3.13 with bpy, bmesh, mathutils (Vector, Matrix, Euler, Quaternion), math, random. C = bpy.context, D = bpy.data. Set a variable named result to get data back (JSON-able), or print().
- Prefer the data API (bpy.data, bmesh, object properties) over bpy.ops: it is faster, works from Engine's runs in any context, and doesn't depend on selection. Operators do work (the run is inside the 3D view's context) but act on the selection and active object, so set them first: ob.select_set(True); C.view_layer.objects.active = ob. For an operator that needs a specific object: with C.temp_override(object=ob, active_object=ob, selected_objects=[ob]): bpy.ops.object.modifier_apply(modifier="Bevel"). Context override dicts passed as the first argument were removed in 4.0.
- New object: me = bpy.data.meshes.new("Name"); ob = bpy.data.objects.new("Name", me); col.objects.link(ob) (or the helper add()). Delete: bpy.data.objects.remove(ob, do_unlink=True). Linked copy: ob2 = ob.copy(); col.objects.link(ob2). Full copy: ob2 = ob.copy(); ob2.data = ob.data.copy().
- Transforms: ob.location, ob.rotation_euler (radians: math.radians(deg)), ob.scale, ob.dimensions, ob.matrix_world. Bake a transform into the mesh: ob.data.transform(Matrix.Translation(v)) / Matrix.Rotation(angle, 4, "Z") / Matrix.Diagonal((sx, sy, sz, 1)). Move the origin: me.transform(Matrix.Translation(-o)); ob.location += o.
- Parent and keep the world place: child.parent = p; child.matrix_parent_inverse = p.matrix_world.inverted().
- Collections: col = bpy.data.collections.new("X"); C.scene.collection.children.link(col). Nest: parent_col.children.link(col).
- Smooth shading (4.1+): me.shade_smooth(); me.set_sharp_from_angle(angle=math.radians(30)) keeps creases sharp. use_auto_smooth is gone since 4.1 (the helper smooth(ob, angle=30) does both).
- Edit mode is not needed: build with bmesh on the mesh data. If you do need edit-mode operators: bpy.ops.object.mode_set(mode="EDIT") with the object active, and back to "OBJECT" at the end of the run.
- Version differences to remember: EEVEE's engine id is "BLENDER_EEVEE_NEXT" in 4.2-4.5 and "BLENDER_EEVEE" in 5.x (use set_engine("EEVEE")); bgl is gone (5.0); the compositor tree is scene.compositing_node_group in 5.x (was scene.node_tree); material.blend_method became surface_render_method ("DITHERED" or "BLENDED") in 4.2; Musgrave texture merged into Noise (4.1); node group sockets are made with ng.interface.new_socket (4.0+); Geometry Nodes modifier inputs moved to mod.properties.inputs in 5.2 (avoid them: set values inside the node group); Boolean solver "EXACT" exists in every version ("FAST" was renamed "FLOAT" in 4.5, "MANIFOLD" is 4.5+).
- When unsure of a name, ask Blender instead of guessing: print([s.name for s in node.inputs]), print(dir(mod)), print(type(x).bl_rna.properties["prop"].enum_items.keys()).`,

  modeling: `## Modeling methods
- From numbers: mesh("Name", verts, faces) with faces as tuples of vertex indices, counter-clockwise seen from outside (normals out). Good for panels, roofs, profiles, anything you can describe with coordinates.
- bmesh, the expert's tool:
  bm = bmesh.new()
  bmesh.ops.create_cube(bm, size=1.0)                       # also create_uvsphere(bm, u_segments=32, v_segments=16, radius=1), create_icosphere(bm, subdivisions=3, radius=1), create_cone(bm, cap_ends=True, segments=32, radius1=1, radius2=0.5, depth=2), create_circle(bm, cap_ends=True, segments=32, radius=1), create_grid(bm, x_segments=10, y_segments=10, size=1)
  bmesh.ops.scale(bm, vec=(w, d, h), verts=bm.verts)        # create_cube's size is the full edge, so this makes a w x d x h box
  bmesh.ops.translate(bm, vec=(0, 0, h / 2), verts=bm.verts)
  top = [f for f in bm.faces if f.normal.z > 0.9]
  r = bmesh.ops.inset_region(bm, faces=top, thickness=0.02, depth=0)       # inset_individual(bm, faces=..., thickness=, depth=) for one inset per face
  r = bmesh.ops.extrude_face_region(bm, geom=top)
  vs = [e for e in r["geom"] if isinstance(e, bmesh.types.BMVert)]
  bmesh.ops.translate(bm, vec=(0, 0, 0.1), verts=vs)
  bmesh.ops.delete(bm, geom=top, context="FACES")         # the faces left behind inside, after extrude_face_region
  bmesh.ops.bevel(bm, geom=bm.edges[:], offset=0.01, segments=3, profile=0.5, affect="EDGES", clamp_overlap=True)
  me = bm_mesh(bm, "Name")                                   # recalculates normals, writes the mesh, frees bm
  Other bmesh.ops: subdivide_edges(bm, edges=, cuts=, use_grid_fill=True), bisect_plane(bm, geom=, plane_co=, plane_no=, clear_inner=, clear_outer=), mirror(bm, geom=, axis="X", merge_dist=0.0001), spin(bm, geom=, cent=, axis=, angle=, steps=, use_duplicate=False), bridge_loops(bm, edges=), solidify(bm, geom=, thickness=), remove_doubles(bm, verts=, dist=), convex_hull(bm, input=), dissolve_limit(bm, angle_limit=, verts=, edges=), rotate(bm, cent=, matrix=Matrix.Rotation(a, 3, "Z"), verts=), extrude_edge_only(bm, edges=), holes_fill(bm, edges=, sides=), contextual_create(bm, geom=). Call bm.verts.ensure_lookup_table() before indexing bm.verts[i].
- Lathe (bottles, vases, glasses, lamps, wheels, columns): a profile of (radius, height) points turned around Z. Make the profile as a chain of vertices in the XZ plane and use bmesh.ops.spin with use_duplicate=False and angle=2*pi, then remove_doubles; or an edge-only mesh plus the SCREW modifier (angle=2*pi, steps=64, axis="Z", use_merge_vertices=True). Add SOLIDIFY for walls and SUBSURF to round it.
- Subdivision modeling (organic, product design): a low, all-quad cage, then SUBSURF levels=2; hold edges sharp with support loops close to the edge (bmesh.ops.bevel with segments=1 and a small offset on the cage) or edge creases (me.attributes "crease_edge" float, 4.0+). Avoid triangles and n-gons on curved areas.
- Hard surface (gadgets, vehicles, sci-fi, furniture): simple forms, BOOLEAN cuts (cutters hidden: cutter.display_type = "WIRE"; cutter.hide_render = True), then BEVEL modifier (limit_method="ANGLE", segments=3, harden_normals=True) and WEIGHTED_NORMAL (keep_sharp=True) last. Smooth shading on the object.
- Symmetry: model one half (x >= 0) and add MIRROR (use_clip=True, use_mirror_merge=True), first in the stack.
- Repeats: ARRAY (count, relative_offset_displace=(1.05, 0, 0), or use_object_offset with an empty for radial arrays: rotate the empty 360/count degrees), or Geometry Nodes instancing for scatter.
- Curves for tubes, cables, pipes, handles, frames, rails, hair-like strands: cu = bpy.data.curves.new("Pipe", "CURVE"); cu.dimensions = "3D"; sp = cu.splines.new("BEZIER"); sp.bezier_points.add(n - 1); for each point p.co = (x, y, z); p.handle_left_type = p.handle_right_type = "AUTO". Thickness: cu.bevel_depth = 0.02; cu.bevel_resolution = 4; cu.use_fill_caps = True. Poly splines: cu.splines.new("POLY"); sp.points.add(n - 1); sp.points[i].co = (x, y, z, 1). A profile shape: cu.bevel_mode = "OBJECT"; cu.bevel_object = profile_curve. NURBS: splines.new("NURBS"), sp.use_endpoint_u = True, sp.order_u = 4.
- Organic tubes and creature bases: SKIN modifier on an edge skeleton (vertex radii: me.skin_vertices[0].data[i].radius = (r, r) after adding the modifier), then SUBSURF.
- Terrain and rough surfaces: create_grid (e.g. 100x100 segments), then DISPLACE with a texture: t = bpy.data.textures.new("Noise", "CLOUDS"); t.noise_scale = 2; modifier(ob, "DISPLACE", texture=t, strength=1.5). Or move bm.verts with mathutils.noise.fractal(v.co * f, H, lacunarity, octaves).
- Text: cu = bpy.data.curves.new("Label", "FONT"); cu.body = "Hello"; cu.size = 0.2; cu.extrude = 0.01; cu.bevel_depth = 0.002; cu.align_x = "CENTER".
- Convert something to a plain mesh: apply_modifiers(ob) (meshes), or bpy.data.meshes.new_from_object(ob.evaluated_get(C.evaluated_depsgraph_get())) for curves and text.`,

  modifiers: `## Modifiers (modifier(ob, TYPE, **settings); order matters, they run top to bottom)
- SUBSURF levels, render_levels, quality. MIRROR use_axis=(True, False, False), use_bisect_axis, use_clip, use_mirror_merge, mirror_object. SOLIDIFY thickness, offset (-1 inward, 1 outward), use_even_offset. BEVEL width, segments, limit_method ("NONE", "ANGLE", "WEIGHT"), angle_limit (radians), profile, harden_normals, affect ("EDGES", "VERTICES"). WEIGHTED_NORMAL keep_sharp. ARRAY count, fit_type ("FIXED_COUNT", "FIT_LENGTH", "FIT_CURVE"), fit_length, curve, use_relative_offset, relative_offset_displace, use_constant_offset, constant_offset_displace, use_object_offset, offset_object, use_merge_vertices. BOOLEAN operation ("DIFFERENCE", "UNION", "INTERSECT"), operand_type ("OBJECT", "COLLECTION"), object, collection, solver "EXACT". SCREW angle, steps, render_steps, screw_offset, axis, use_merge_vertices, use_normal_flip. CURVE object, deform_axis ("POS_X"…). SIMPLE_DEFORM deform_method ("BEND", "TWIST", "TAPER", "STRETCH"), angle, factor, deform_axis ("X", "Y", "Z"), origin (an empty). DISPLACE texture, strength, mid_level, direction. LATTICE object. CAST cast_type ("SPHERE", "CYLINDER", "CUBOID"), factor. SMOOTH factor, iterations. SHRINKWRAP target, wrap_method, offset. WELD merge_threshold. DECIMATE ratio (or decimate_type "DISSOLVE", angle_limit for low poly). REMESH mode "VOXEL", voxel_size. WIREFRAME thickness. TRIANGULATE. SKIN. NODES node_group.
- Typical stacks: hard surface MIRROR, BOOLEAN(s), BEVEL, WEIGHTED_NORMAL. Organic MIRROR, SUBSURF. Shell SOLIDIFY, BEVEL, SUBSURF. Low poly DECIMATE (DISSOLVE) with flat shading.
- Apply only when needed (a later step must see the result): apply_modifiers(ob).`,

  materials: `## Materials (Principled BSDF, 4.0+ socket names)
- material("Oak", color=(0.42, 0.25, 0.12), roughness=0.55) makes or updates one; assign(ob, mat). Extra inputs: emission=(r, g, b), emission_strength, alpha, transmission, coat, coat_roughness, subsurface, ior, specular, sheen, or any socket name: "Base Color", "Metallic", "Roughness", "IOR", "Alpha", "Normal", "Subsurface Weight", "Subsurface Radius", "Subsurface Scale", "Specular IOR Level", "Specular Tint", "Anisotropic", "Transmission Weight", "Coat Weight", "Coat Roughness", "Coat Tint", "Sheen Weight", "Sheen Tint", "Emission Color", "Emission Strength", "Thin Film Thickness" (4.2+).
- Colors are linear RGB 0-1 (sRGB 128/255 is about 0.22 linear: square it, roughly). Real values: white paint 0.8, snow 0.85, concrete 0.35-0.5, asphalt 0.05, charcoal 0.03. Nothing is pure black or white.
- Presets: metal (metallic=1, roughness 0.15-0.45, color = the metal's tint: steel 0.56,0.57,0.58; gold 1.0,0.77,0.34; copper 0.95,0.64,0.54; aluminum 0.91,0.92,0.92). Plastic (roughness 0.3-0.5). Rubber (0.02 color, roughness 0.8). Glass (transmission=1, roughness=0, ior=1.45 or 1.5; in EEVEE also C.scene.eevee.use_raytracing = True). Water ior 1.33. Car paint (roughness 0.35, coat=1, coat_roughness=0.03). Skin (subsurface 0.2-0.4, "Subsurface Radius" (1, 0.2, 0.1)). Emissive light (emission color, emission_strength 5-50). Fabric (sheen 0.5, roughness 0.8).
- Several materials on one object: assign(ob, mat, slot=i), then poly.material_index = i for the faces (in bmesh: f.material_index = i).
- Procedural texturing, the node way (nt = mat.node_tree; b = principled(mat)):
  tc = nt.nodes.new("ShaderNodeTexCoord"); mp = nt.nodes.new("ShaderNodeMapping"); nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
  n = nt.nodes.new("ShaderNodeTexNoise"); n.inputs["Scale"].default_value = 8; n.inputs["Detail"].default_value = 6; nt.links.new(mp.outputs["Vector"], n.inputs["Vector"])
  ramp = nt.nodes.new("ShaderNodeValToRGB"); ramp.color_ramp.elements[0].color = (0.3, 0.18, 0.08, 1); ramp.color_ramp.elements[1].color = (0.5, 0.32, 0.15, 1); ramp.color_ramp.elements.new(0.5)
  nt.links.new(n.outputs["Fac"], ramp.inputs["Fac"]); nt.links.new(ramp.outputs["Color"], b.inputs["Base Color"])
  bump = nt.nodes.new("ShaderNodeBump"); bump.inputs["Strength"].default_value = 0.2; nt.links.new(n.outputs["Fac"], bump.inputs["Height"]); nt.links.new(bump.outputs["Normal"], b.inputs["Normal"])
  Other nodes: ShaderNodeTexVoronoi (outputs "Distance", "Color"), ShaderNodeTexWave (wood rings and stripes: wave_type "RINGS" or "BANDS", inputs "Scale", "Distortion", "Detail"), ShaderNodeTexBrick, ShaderNodeTexChecker, ShaderNodeTexGradient, ShaderNodeTexMagic, ShaderNodeMapRange, ShaderNodeMath (operation), ShaderNodeHueSaturation, ShaderNodeLayerWeight ("Facing", "Fresnel"), ShaderNodeAmbientOcclusion, ShaderNodeObjectInfo ("Random" per object), ShaderNodeAttribute, ShaderNodeMixShader (inputs [0] factor, [1] and [2] shaders), ShaderNodeEmission, ShaderNodeBsdfGlass, ShaderNodeTexImage (image = bpy.data.images.load(path) only for a file the user named), ShaderNodeNormalMap, ShaderNodeDisplacement (Cycles; mat.displacement_method = "BOTH" in 4.1+).
  ShaderNodeMix (data_type = "RGBA", blend_type = "MULTIPLY"/"MIX"/"OVERLAY"…) has several sockets with the same names; pick by type: a = [s for s in m.inputs if s.name == "A" and s.type == "RGBA"][0], and the result is [s for s in m.outputs if s.type == "RGBA"][0]. The helpers inp(node, name, type) and out(node, name, type) do that.
- Wood: Wave "BANDS" or "RINGS" with Distortion 4-8, stretched by Mapping scale (1, 1, 8) along the grain, through a ColorRamp of two browns, roughness 0.5. Worn metal: Noise into Roughness through a MapRange (0.2 to 0.5). Concrete: Noise and Voronoi mixed, bump 0.1.
- UVs: for image textures add UVs with bmesh (uv = bm.loops.layers.uv.verify(); set l[uv].uv per loop) or use "Generated"/"Object" texture coordinates, which need no UVs and suit procedural materials.`,

  geonodes: `## Geometry Nodes from Python (scatter, procedural arrays, parametric parts)
  ng = bpy.data.node_groups.new("Scatter", "GeometryNodeTree")
  if hasattr(ng, "is_modifier"): ng.is_modifier = True
  ng.interface.new_socket(name="Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
  ng.interface.new_socket(name="Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
  N, L = ng.nodes, ng.links
  gi = N.new("NodeGroupInput"); go = N.new("NodeGroupOutput")
  dist = N.new("GeometryNodeDistributePointsOnFaces"); dist.inputs["Density"].default_value = 20
  info = N.new("GeometryNodeObjectInfo"); info.inputs["Object"].default_value = rock; info.transform_space = "RELATIVE"   # rock: an object to scatter
  inst = N.new("GeometryNodeInstanceOnPoints")
  rnd = N.new("FunctionNodeRandomValue"); rnd.data_type = "FLOAT"; inp(rnd, "Min", "VALUE").default_value = 0.5; inp(rnd, "Max", "VALUE").default_value = 1.2
  join = N.new("GeometryNodeJoinGeometry")
  L.new(gi.outputs["Geometry"], dist.inputs["Mesh"]); L.new(dist.outputs["Points"], inst.inputs["Points"])
  L.new(info.outputs["Geometry"], inst.inputs["Instance"]); L.new(dist.outputs["Rotation"], inst.inputs["Rotation"])
  L.new(out(rnd, "Value", "VALUE"), inst.inputs["Scale"])
  L.new(gi.outputs["Geometry"], join.inputs["Geometry"]); L.new(inst.outputs["Instances"], join.inputs["Geometry"]); L.new(join.outputs["Geometry"], go.inputs["Geometry"])
  modifier(ground, "NODES", node_group=ng)
- Useful nodes: GeometryNodeMeshCube/MeshUVSphere/MeshCylinder/MeshCone/MeshGrid/MeshLine/MeshCircle/MeshIcoSphere, GeometryNodeCurvePrimitiveCircle/CurvePrimitiveLine/CurveSpiral, GeometryNodeCurveToMesh ("Curve", "Profile Curve", "Fill Caps"), GeometryNodeResampleCurve, GeometryNodeInstanceOnPoints, GeometryNodeRealizeInstances, GeometryNodeTransform, GeometryNodeSetPosition ("Offset"), GeometryNodeInputPosition, GeometryNodeInputNormal, GeometryNodeInputIndex, GeometryNodeExtrudeMesh, GeometryNodeSubdivisionSurface, GeometryNodeMeshBoolean, GeometryNodeMergeByDistance, GeometryNodeSetMaterial ("Material"), GeometryNodeSetShadeSmooth, GeometryNodeCollectionInfo, GeometryNodeDeleteGeometry, GeometryNodeMeshToPoints, FunctionNodeRandomValue, ShaderNodeMath, ShaderNodeVectorMath, ShaderNodeCombineXYZ, ShaderNodeSeparateXYZ, ShaderNodeTexNoise, ShaderNodeFloatCurve.
- Set values on the nodes (default_value), not on the modifier: modifier inputs changed between versions (5.2). Hide the scattered source object (hide_set(True), hide_render = True) or keep it off to the side.`,

  scene: `## Lights, camera, world, render
- Lights: L = bpy.data.lights.new("Key", "AREA"); L.energy = 500 (watts; point/spot/area); L.size = 2; L.color = (1, 0.95, 0.9); ob = add("Key", L, location=(3, -3, 4)); look_at(ob, target). Sun: type "SUN", energy 3-5 (it's strength, not watts), angle for softness. Studio three-point for an object ~1 m: key AREA 300-800 W at 45° front-side and above, fill at half or less on the other side, rim behind and above. Scale energy with distance squared.
- World: w = C.scene.world or bpy.data.worlds.new("World"); C.scene.world = w; if hasattr(w, "use_nodes") and not w.use_nodes: w.use_nodes = True; bg = w.node_tree.nodes.get("Background"); bg.inputs["Color"].default_value = (0.05, 0.05, 0.06, 1); bg.inputs["Strength"].default_value = 1. A sky: ShaderNodeTexSky into Background "Color" (list its sky_type choices with type(sky).bl_rna.properties["sky_type"].enum_items.keys(); they changed in 5.0).
- Camera: cd = bpy.data.cameras.new("Camera"); cd.lens = 50 (35 wide, 85 portrait product); cam = add("Camera", cd, location=(4, -5, 2.5)); look_at(cam, target); C.scene.camera = cam. Depth of field: cd.dof.use_dof = True; cd.dof.focus_object = target; cd.dof.aperture_fstop = 2.8. A low camera looks heroic, a high one miniature.
- Backdrop: a plane bent upward behind the object (an infinite curve: a grid with its back row raised, smoothed with SUBSURF) in a neutral 0.6-0.8 gray.
- Viewport: viewport("MATERIAL") to see materials and lights, viewport("SOLID") to judge shape, frame() to zoom to everything, frame([ob]) to one object. Look at it with take_screenshot.
- Render: set_engine("EEVEE") for quick, set_engine("CYCLES") for quality (C.scene.cycles.samples = 128; C.scene.cycles.use_denoising = True; C.scene.cycles.device = "GPU" when a GPU is set up in Preferences). C.scene.render.resolution_x/_y, film_transparent. Render to a file only when asked: C.scene.render.filepath = "//render.png"; bpy.ops.render.render(write_still=True) (it blocks Blender while it renders; Engine waits up to 3 minutes, so keep samples modest). Color management: C.scene.view_settings.view_transform ("AgX" in 4.0+ is default; "Filmic" in older files), look ("AgX - Punchy" etc.).
- Animation: ob.keyframe_insert(data_path="location", frame=1) after setting the value; C.scene.frame_start/frame_end; turntable: an empty at the center, rotation_euler z keyframed 0 → 2*pi over 120 frames, the camera parented to it. Don't reach into action.fcurves (it changed in 5.0, slotted actions).
- Save only when asked: bpy.ops.wm.save_mainfile() (saved file) or save_as_mainfile(filepath=...). Export: bpy.ops.wm.obj_export(filepath=...), bpy.ops.export_scene.gltf(filepath=...), bpy.ops.wm.stl_export(filepath=...) (4.2+), bpy.ops.wm.usd_export(filepath=...).`,

  recipes: `## Recipes (short, adapt them)
- Lathe object (vase):
  prof = [(0.0, 0), (0.06, 0), (0.07, 0.01), (0.09, 0.08), (0.06, 0.2), (0.035, 0.26), (0.045, 0.3)]
  bm = bmesh.new(); vs = [bm.verts.new((r, 0, z)) for r, z in prof]
  for a, b in zip(vs, vs[1:]): bm.edges.new((a, b))
  bmesh.ops.spin(bm, geom=bm.verts[:] + bm.edges[:], cent=(0, 0, 0), axis=(0, 0, 1), angle=math.tau, steps=64, use_duplicate=False)
  bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-5)
  col = collection("Vase"); v = add("Vase", bm_mesh(bm, "Vase"), col); modifier(v, "SOLIDIFY", thickness=0.004, offset=-1); modifier(v, "SUBSURF", levels=2, render_levels=2); smooth(v)
- Table: a top box (1.6 x 0.9 x 0.04 at z = 0.73), four legs (0.05 x 0.05 x 0.71) inset 0.06 from the corners, an apron (0.02 thick, 0.1 tall) under the top; BEVEL width 0.004 segments 3 on all; wood material.
- Chair: seat 0.45 x 0.45 x 0.04 at z 0.43-0.47, legs to the floor, back posts continuing up to ~0.9 m tilted back 8-10°, 2-3 back slats; a cushion as a box with BEVEL width 0.03 segments 4 plus SUBSURF.
- Car blockout: body as a box 4.5 x 1.8 x 0.7 at z 0.35-1.05, cabin a tapered box (bmesh scale the top face to ~0.75) 2.3 x 1.6 x 0.45 on top, set back from the center; wheels as cylinders (radius 0.33, width 0.22, rotated 90° on X) at x ±1.35, y ±0.8, z 0.33; cut the wheel arches with BOOLEAN DIFFERENCE cylinders r 0.38; then refine with SUBSURF on a quad cage, windows as inset faces with a dark glass material, lights as emissive insets.
- Tree: trunk and branches as curves with bevel_depth tapering (radius per point: sp.bezier_points[i].radius), or a SKIN skeleton; foliage as icospheres (subdivisions 2-3) displaced with a CLOUDS texture, green two-tone material, or a Geometry Nodes scatter of leaf planes on the crown.
- Building: floors with ARRAY (relative offset on Z), windows as an ARRAY of boolean cutters or inset faces, a roof from mesh() coordinates, trim as thin boxes with BEVEL.
- Low-poly style: few segments (6-12), DECIMATE DISSOLVE, flat shading (no smooth()), flat vivid colors, a soft sun and a colored world.
- Rocks: an icosphere (subdivisions 4) with DISPLACE (CLOUDS, noise_scale 0.6, strength 0.3), then a second finer DISPLACE, flat-ish gray with noise roughness; scale non-uniformly for variety.
- Character base: a SKIN skeleton (spine, neck, head, limbs from vertex positions at real joint heights: hip 0.95, shoulder 1.45, head top 1.75), MIRROR on X, SUBSURF 2. Refine with sculpting by hand later; tell the user that's their part.
- Cloth draped on a table: a grid with a CLOTH modifier and the table as COLLISION needs simulation playback; prefer modeling the drape (grid, SOLIDIFY, SUBSURF, then shape it with SIMPLE_DEFORM or by moving vertices with a falloff).`,
};

SECTIONS.helpers = `## Engine's helpers (ready in every run)
collection(name, clear=True) → a collection in the scene; clear=True deletes the objects already in it first, so re-running a part replaces it.
add(name, data=None, collection=None, location=, rotation=(degrees), scale=, parent=) → a new object (data None: an empty).
mesh(name, verts, faces=(), edges=()) → a mesh from coordinates. bm_mesh(bm, name) → a mesh from a bmesh (normals fixed, bm freed).
material(name, color, metallic, roughness, **inputs) → a Principled material (made or updated). principled(mat) → its BSDF node. assign(ob, mat, slot=None).
smooth(ob, angle=None) → smooth shading, edges sharper than angle (degrees) kept hard.
modifier(ob, TYPE, name=None, **settings) → the new modifier. apply_modifiers(ob) bakes them into the mesh.
inp(node, name, kind=None) / out(node, name, kind=None) → the node's socket by name (and type: VALUE, VECTOR, RGBA, INT, BOOLEAN, GEOMETRY…), skipping hidden ones.
look_at(ob, target) → a Track To constraint (cameras, lights). set_engine("EEVEE"|"CYCLES"|"WORKBENCH").
viewport("SOLID"|"MATERIAL"|"RENDERED"|"WIREFRAME"). frame(objects=None) zooms the 3D view to them (default all).
clear_scene() deletes every object (only when the user asked for a fresh scene). summary() → the scene as a dict.`;

export const GUIDE_TOPICS = ['all', ...Object.keys(SECTIONS)];
export const guideSection = (topic) => SECTIONS[topic] ?? Object.values(SECTIONS).join('\n\n');
export const BLENDER_GUIDE = `# Engine's Blender guide
You build in the user's open Blender by running Python with blender action run. Read this once per chat; blender action guide with a topic (${Object.keys(SECTIONS).join(', ')}) shows one part again.

${Object.values(SECTIONS).join('\n\n')}`;
