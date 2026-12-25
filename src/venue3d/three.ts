// Every name of three, and of its addons, that the 3D view's modules use: they import each from here, so that the
// built entry imports three once, under its own names, where it imported it once for each of its modules, under
// names made up to keep them apart (`Vector37`), which made the file 335 bytes larger gzipped (docs/benchmark.md).

export { AdditiveBlending, BackSide, Box3, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DataTexture, DirectionalLight, DoubleSide, Euler, ExtrudeGeometry, FrontSide, Group, HemisphereLight, InstancedBufferAttribute, InstancedMesh, Light, LineBasicMaterial, LineLoop, LinearFilter, MathUtils, Matrix4, Mesh, MeshBasicMaterial, MeshDepthMaterial, MeshPhysicalMaterial, MeshStandardMaterial, NeutralToneMapping, PCFShadowMap, PMREMGenerator, PerspectiveCamera, Plane, PlaneGeometry, PointLight, Points, PointsMaterial, QuadraticBezierCurve3, Quaternion, Raycaster, RepeatWrapping, RingGeometry, SRGBColorSpace, Scene, ShaderChunk, ShaderMaterial, Shape, ShapeGeometry, Sphere, SpotLight, Vector2, Vector3, WebGLRenderTarget, WebGLRenderer } from 'three';
export type { Camera, Material, Object3D, Texture } from 'three';
export { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
export { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
export { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
