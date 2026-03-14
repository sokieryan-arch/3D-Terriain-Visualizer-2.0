import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, PerspectiveCamera, Sky, Environment } from '@react-three/drei';
import React, { Suspense, useMemo, useRef, useEffect, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls as OrbitControlsImpl } from 'three-stdlib';

interface TerrainViewerProps {
  elevationData: Float32Array;
  width: number;
  height: number;
  texture: THREE.Texture | null;
  exaggeration?: number;
  waterEnabled?: boolean;
  waterLevel?: number;
  exportTrigger?: number;
  exportScale?: number;
  onExportComplete?: () => void;
}

const SceneExporter: React.FC<{ trigger: number; scale: number; onComplete: () => void }> = ({ trigger, scale, onComplete }) => {
  const { gl, scene, camera } = useThree();
  const lastTrigger = useRef(trigger);

  useEffect(() => {
    if (trigger > 0 && trigger !== lastTrigger.current) {
      lastTrigger.current = trigger;
      
      const exportHighRes = async () => {
        // Save original state
        const originalSize = new THREE.Vector2();
        gl.getSize(originalSize);
        const originalPixelRatio = gl.getPixelRatio();
        
        // Calculate target resolution
        // For 100MB PNG, we aim for roughly 8K to 12K
        // We'll cap the scale to ensure we don't exceed browser canvas limits (usually 16384)
        const maxDimension = 12000; 
        let targetWidth = originalSize.x * scale;
        let targetHeight = originalSize.y * scale;
        
        const aspectRatio = originalSize.x / originalSize.y;
        
        if (targetWidth > maxDimension) {
          targetWidth = maxDimension;
          targetHeight = targetWidth / aspectRatio;
        }
        if (targetHeight > maxDimension) {
          targetHeight = maxDimension;
          targetWidth = targetHeight * aspectRatio;
        }

        console.log(`Starting High-Res Export: ${Math.round(targetWidth)}x${Math.round(targetHeight)}`);

        try {
          // 1. Prepare Renderer
          gl.setPixelRatio(1);
          gl.setSize(targetWidth, targetHeight, false);
          
          if (camera instanceof THREE.PerspectiveCamera) {
            camera.aspect = targetWidth / targetHeight;
            camera.updateProjectionMatrix();
          }

          // 2. Render
          gl.render(scene, camera);
          
          // 3. Convert to Blob (more memory efficient than toDataURL)
          const blob = await new Promise<Blob | null>((resolve) => {
            gl.domElement.toBlob((b) => resolve(b), 'image/png', 1.0);
          });

          if (blob) {
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.download = `terrain-ultra-hd-${Math.round(targetWidth)}x${Math.round(targetHeight)}.png`;
            link.href = url;
            link.click();
            
            // Cleanup
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }
        } catch (err) {
          console.error("Export failed:", err);
          alert("Export failed: The resolution is too high for your hardware. Try a smaller window size or standard HD export.");
        } finally {
          // Restore original state
          gl.setPixelRatio(originalPixelRatio);
          gl.setSize(originalSize.x, originalSize.y, true);
          
          if (camera instanceof THREE.PerspectiveCamera) {
            camera.aspect = originalSize.x / originalSize.y;
            camera.updateProjectionMatrix();
          }
          
          onComplete();
        }
      };

      exportHighRes();
    }
  }, [trigger, scale, gl, scene, camera, onComplete]);

  return null;
};

const Water: React.FC<{ width: number; height: number; level: number; exaggeration: number }> = ({ width, height, level, exaggeration }) => {
  const meshRef = useRef<THREE.Mesh>(null);
  
  useFrame((state) => {
    if (meshRef.current) {
      // Subtle ripple animation
      meshRef.current.position.y = (level * exaggeration) + Math.sin(state.clock.getElapsedTime() * 0.5) * 0.05;
    }
  });

  return (
    <mesh ref={meshRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, level * exaggeration, 0]}>
      <planeGeometry args={[width, height]} />
      <meshStandardMaterial 
        color="#0077be" 
        transparent 
        opacity={0.7} 
        roughness={0.1} 
        metalness={0.8}
        envMapIntensity={2}
      />
    </mesh>
  );
};

const TerrainMesh: React.FC<TerrainViewerProps> = ({ elevationData, width, height, texture, exaggeration = 1 }) => {
  const meshRef = useRef<THREE.Mesh>(null);

  const { geometry, position } = useMemo(() => {
    const geometry = new THREE.PlaneGeometry(width, height, width - 1, height - 1);
    const position = geometry.attributes.position;

    for (let i = 0; i < elevationData.length; i++) {
      // Three.js PlaneGeometry is XY plane by default, we want to modify Z for height
      // The vertices are ordered row by row
      position.setZ(i, elevationData[i] * exaggeration);
    }

    position.needsUpdate = true;
    geometry.computeVertexNormals();
    
    return { geometry, position };
  }, [elevationData, width, height, exaggeration]);

  return (
    <mesh ref={meshRef} geometry={geometry} rotation={[-Math.PI / 2, 0, 0]}>
      <meshStandardMaterial 
        map={texture} 
        color={texture ? "white" : "#4ade80"} 
        roughness={0.8}
        metalness={0.1}
        side={THREE.DoubleSide}
      />
    </mesh>
  );
};

const WASDControls: React.FC<{ speed?: number }> = ({ speed = 1.0 }) => {
  const { camera, gl } = useThree();
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const keys = useRef<Set<string>>(new Set());

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => keys.current.add(e.key.toLowerCase());
    const handleKeyUp = (e: KeyboardEvent) => keys.current.delete(e.key.toLowerCase());
    
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, []);

  useFrame((state, delta) => {
    if (keys.current.size === 0) return;

    // Get camera direction but project it onto the XZ plane
    const direction = new THREE.Vector3();
    camera.getWorldDirection(direction);
    direction.y = 0;
    direction.normalize();

    const side = new THREE.Vector3().crossVectors(camera.up, direction).normalize();
    
    const moveVector = new THREE.Vector3(0, 0, 0);
    const moveSpeed = speed * delta * 500; // Adjust speed multiplier as needed

    if (keys.current.has('w')) moveVector.add(direction.clone().multiplyScalar(moveSpeed));
    if (keys.current.has('s')) moveVector.add(direction.clone().multiplyScalar(-moveSpeed));
    if (keys.current.has('a')) moveVector.add(side.clone().multiplyScalar(moveSpeed));
    if (keys.current.has('d')) moveVector.add(side.clone().multiplyScalar(-moveSpeed));

    if (moveVector.length() > 0) {
      camera.position.add(moveVector);
      // We also need to move the OrbitControls target to keep the orbit point relative
      const controls = (state as any).controls as OrbitControlsImpl;
      if (controls) {
        controls.target.add(moveVector);
        controls.update();
      }
    }
  });

  return null;
};

const LoadingFallback = () => (
  <mesh rotation={[-Math.PI / 2, 0, 0]}>
    <planeGeometry args={[100, 100]} />
    <meshStandardMaterial color="#1a1a1a" wireframe />
  </mesh>
);

export const TerrainViewer: React.FC<TerrainViewerProps & { className?: string }> = (props) => {
  return (
    <div className={`w-full h-full bg-black rounded-xl overflow-hidden shadow-2xl border border-white/10 ${props.className}`}>
      <Canvas shadows gl={{ preserveDrawingBuffer: true, antialias: true }}>
        <Suspense fallback={<LoadingFallback />}>
          <SceneExporter 
            trigger={props.exportTrigger || 0} 
            scale={props.exportScale || 1}
            onComplete={props.onExportComplete || (() => {})} 
          />
          <PerspectiveCamera makeDefault position={[0, Math.max(props.width, props.height), Math.max(props.width, props.height)]} fov={50} />
          <OrbitControls makeDefault minDistance={10} maxDistance={Math.max(props.width, props.height) * 4} />
          <WASDControls speed={Math.max(props.width, props.height) / 100} />
          
          <ambientLight intensity={0.5} />
          <directionalLight 
            position={[100, 100, 50]} 
            intensity={1.5} 
            castShadow 
            shadow-mapSize={[2048, 2048]}
          />
          <pointLight position={[-100, 50, -50]} intensity={0.5} color="#4f46e5" />

          <TerrainMesh {...props} />
          
          {props.waterEnabled && (
            <Water 
              width={props.width} 
              height={props.height} 
              level={props.waterLevel || 0} 
              exaggeration={props.exaggeration || 1} 
            />
          )}

          <Sky distance={450000} sunPosition={[0, 1, 0]} inclination={0} azimuth={0.25} />
          <Environment preset="forest" />
        </Suspense>
      </Canvas>
      
      <div className="absolute bottom-4 left-4 bg-black/60 backdrop-blur-md p-3 rounded-lg border border-white/20 text-white text-xs pointer-events-none">
        <p className="font-mono opacity-70 mb-1 uppercase tracking-wider">Terrain Info</p>
        <p>Resolution: {props.width} x {props.height}</p>
        <p>Exaggeration: {props.exaggeration?.toFixed(1)}x</p>
        <div className="mt-2 pt-2 border-t border-white/10 opacity-60">
          <p>WASD: Move Camera</p>
          <p>Mouse: Rotate / Zoom</p>
        </div>
      </div>
    </div>
  );
};
