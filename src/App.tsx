import React, { useState, useCallback, useRef } from 'react';
import { fromBlob } from 'geotiff';
import * as THREE from 'three';
import { TerrainViewer } from './components/TerrainViewer';
import { Upload, FileType, Layers, Info, Loader2, Sliders, Image as ImageIcon, Mountain, Camera } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

interface TerrainData {
  elevation: Float32Array;
  width: number;
  height: number;
  texture: THREE.Texture | null;
  elevationFile?: string;
  imageryFile?: string;
  minElevation: number;
  maxElevation: number;
}

export default function App() {
  const [terrainData, setTerrainData] = useState<TerrainData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exaggeration, setExaggeration] = useState(0.05);
  const [waterEnabled, setWaterEnabled] = useState(false);
  const [waterLevel, setWaterLevel] = useState(0);
  const [exportTrigger, setExportTrigger] = useState(0);
  const [exportScale, setExportScale] = useState(1);
  const [exporting, setExporting] = useState(false);
  
  const elevationInputRef = useRef<HTMLInputElement>(null);
  const imageryInputRef = useRef<HTMLInputElement>(null);

  // Helper to create a color ramp texture for elevation-only data
  const createColorRampTexture = (elevation: Float32Array, width: number, height: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < elevation.length; i++) {
      if (elevation[i] < min) min = elevation[i];
      if (elevation[i] > max) max = elevation[i];
    }
    const range = max - min || 1;

    const imageData = ctx.createImageData(width, height);
    for (let i = 0; i < elevation.length; i++) {
      const normalized = (elevation[i] - min) / range;
      
      // Simple terrain color ramp: Blue (low) -> Green -> Brown -> White (high)
      let r, g, b;
      if (normalized < 0.2) { // Water/Lowland
        r = 30; g = 60; b = 150;
      } else if (normalized < 0.5) { // Grass/Forest
        r = 50 + (normalized - 0.2) * 100;
        g = 150;
        b = 50;
      } else if (normalized < 0.8) { // Mountain/Rock
        r = 120 + (normalized - 0.5) * 100;
        g = 100 + (normalized - 0.5) * 50;
        b = 80;
      } else { // Snow
        r = 220 + (normalized - 0.8) * 175;
        g = 220 + (normalized - 0.8) * 175;
        b = 255;
      }

      imageData.data[i * 4] = r;
      imageData.data[i * 4 + 1] = g;
      imageData.data[i * 4 + 2] = b;
      imageData.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(imageData, 0, 0);
    return new THREE.CanvasTexture(canvas);
  };

  const readImagePixels = (file: File): Promise<{ width: number, height: number, r: Uint8Array, g: Uint8Array, b: Uint8Array, a: Uint8Array }> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const MAX_DIMENSION = 1024;
          let width = img.width;
          let height = img.height;

          if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
            const ratio = width / height;
            if (ratio > 1) {
              width = MAX_DIMENSION;
              height = Math.round(MAX_DIMENSION / ratio);
            } else {
              height = MAX_DIMENSION;
              width = Math.round(MAX_DIMENSION * ratio);
            }
          }

          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Failed to get canvas context'));
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          const imageData = ctx.getImageData(0, 0, width, height);
          const data = imageData.data;
          
          const r = new Uint8Array(width * height);
          const g = new Uint8Array(width * height);
          const b = new Uint8Array(width * height);
          const a = new Uint8Array(width * height);

          for (let i = 0; i < data.length / 4; i++) {
            r[i] = data[i * 4];
            g[i] = data[i * 4 + 1];
            b[i] = data[i * 4 + 2];
            a[i] = data[i * 4 + 3];
          }

          resolve({ width, height, r, g, b, a });
        };
        img.onerror = () => reject(new Error('Failed to load image'));
        img.src = e.target?.result as string;
      };
      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsDataURL(file);
    });
  };

  const processFiles = async (elevationFile?: File, imageryFile?: File) => {
    setLoading(true);
    setError(null);
    try {
      let width = terrainData?.width || 0;
      let height = terrainData?.height || 0;
      let elevation = terrainData?.elevation || null;
      let texture = terrainData?.texture || null;
      let eName = terrainData?.elevationFile;
      let iName = terrainData?.imageryFile;

      const MAX_DIMENSION = 1024;

      // 1. Process Elevation if provided
      if (elevationFile) {
        const isTiff = elevationFile.name.toLowerCase().endsWith('.tif') || elevationFile.name.toLowerCase().endsWith('.tiff');
        
        if (isTiff) {
          const tiff = await fromBlob(elevationFile);
          const image = await tiff.getImage();
          if (width === 0) {
            const origW = image.getWidth();
            const origH = image.getHeight();
            if (origW > MAX_DIMENSION || origH > MAX_DIMENSION) {
              const ratio = origW / origH;
              if (ratio > 1) { width = MAX_DIMENSION; height = Math.round(MAX_DIMENSION / ratio); }
              else { height = MAX_DIMENSION; width = Math.round(MAX_DIMENSION * ratio); }
            } else {
              width = origW; height = origH;
            }
          }
          const rasters = await image.readRasters({ width, height });
          elevation = new Float32Array((rasters.length >= 4 ? rasters[3] : rasters[0]) as any);
          
          if (rasters.length >= 3 && !imageryFile && !texture) {
            const r = rasters[0] as any;
            const g = rasters[1] as any;
            const b = rasters[2] as any;
            const canvas = document.createElement('canvas');
            canvas.width = width; canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              const imgData = ctx.createImageData(width, height);
              for (let i = 0; i < r.length; i++) {
                imgData.data[i * 4] = r[i];
                imgData.data[i * 4 + 1] = g[i];
                imgData.data[i * 4 + 2] = b[i];
                imgData.data[i * 4 + 3] = 255;
              }
              ctx.putImageData(imgData, 0, 0);
              texture = new THREE.CanvasTexture(canvas);
            }
          }
        } else {
          // Handle PNG/JPG as heightmap
          const { width: imgW, height: imgH, r } = await readImagePixels(elevationFile);
          if (width === 0) {
            width = imgW;
            height = imgH;
          }
          // If dimensions don't match, we'd ideally resample, but for simplicity let's assume first file sets dimensions
          // or just use the pixels as is if they match.
          elevation = new Float32Array(width * height);
          for (let i = 0; i < r.length; i++) {
            elevation[i] = r[i]; // Use red channel or grayscale value
          }
        }
        eName = elevationFile.name;
      }

      // 2. Process Imagery if provided
      if (imageryFile) {
        const isTiff = imageryFile.name.toLowerCase().endsWith('.tif') || imageryFile.name.toLowerCase().endsWith('.tiff');
        
        if (isTiff) {
          const tiff = await fromBlob(imageryFile);
          const image = await tiff.getImage();
          if (width === 0) {
            const origW = image.getWidth();
            const origH = image.getHeight();
            if (origW > MAX_DIMENSION || origH > MAX_DIMENSION) {
              const ratio = origW / origH;
              if (ratio > 1) { width = MAX_DIMENSION; height = Math.round(MAX_DIMENSION / ratio); }
              else { height = MAX_DIMENSION; width = Math.round(MAX_DIMENSION * ratio); }
            } else {
              width = origW; height = origH;
            }
          }
          const rasters = await image.readRasters({ width, height });
          if (rasters.length >= 3) {
            const r = rasters[0] as any;
            const g = rasters[1] as any;
            const b = rasters[2] as any;
            const canvas = document.createElement('canvas');
            canvas.width = width; canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              const imgData = ctx.createImageData(width, height);
              for (let i = 0; i < r.length; i++) {
                imgData.data[i * 4] = r[i];
                imgData.data[i * 4 + 1] = g[i];
                imgData.data[i * 4 + 2] = b[i];
                imgData.data[i * 4 + 3] = 255;
              }
              ctx.putImageData(imgData, 0, 0);
              texture = new THREE.CanvasTexture(canvas);
            }
          }
        } else {
          // Handle PNG/JPG as texture
          const { width: imgW, height: imgH, r, g, b } = await readImagePixels(imageryFile);
          if (width === 0) {
            width = imgW;
            height = imgH;
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            const imgData = ctx.createImageData(width, height);
            for (let i = 0; i < r.length; i++) {
              imgData.data[i * 4] = r[i];
              imgData.data[i * 4 + 1] = g[i];
              imgData.data[i * 4 + 2] = b[i];
              imgData.data[i * 4 + 3] = 255;
            }
            ctx.putImageData(imgData, 0, 0);
            texture = new THREE.CanvasTexture(canvas);
          }
        }
        iName = imageryFile.name;
      }

      // Final checks and fallbacks
      if (!elevation && width > 0) {
        elevation = new Float32Array(width * height).fill(0);
      }

      if (!texture && elevation && width > 0) {
        texture = createColorRampTexture(elevation, width, height);
      }

      if (elevation && width > 0) {
        // Calculate min/max elevation safely for large arrays
        let min = Infinity;
        let max = -Infinity;
        for (let i = 0; i < elevation.length; i++) {
          const val = elevation[i];
          if (val < min) min = val;
          if (val > max) max = val;
        }
        setWaterLevel(min);

        setTerrainData({ 
          elevation, 
          width, 
          height, 
          texture,
          elevationFile: eName,
          imageryFile: iName,
          minElevation: min,
          maxElevation: max
        });
      }
    } catch (err) {
      console.error(err);
      setError(err instanceof Error ? err.message : 'Processing failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-white font-sans selection:bg-indigo-500/30">
      <header className="fixed top-0 left-0 right-0 z-50 bg-black/40 backdrop-blur-xl border-b border-white/5 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-indigo-600 rounded-lg flex items-center justify-center shadow-lg shadow-indigo-500/20">
            <Layers className="text-white w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">Terrain Engine Pro</h1>
            <p className="text-[10px] text-white/40 uppercase tracking-[0.2em] font-medium">Multispectral 3D Visualizer</p>
          </div>
        </div>
        
        <div className="flex items-center gap-3">
          <button 
            onClick={() => elevationInputRef.current?.click()}
            className="px-4 py-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-full text-xs font-medium transition-all flex items-center gap-2"
          >
            <Mountain size={14} />
            {terrainData?.elevationFile ? 'Change DEM' : 'Add Elevation'}
          </button>
          <button 
            onClick={() => imageryInputRef.current?.click()}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 rounded-full text-xs font-medium transition-all flex items-center gap-2 shadow-lg shadow-indigo-500/20"
          >
            <ImageIcon size={14} />
            {terrainData?.imageryFile ? 'Change Imagery' : 'Add Imagery'}
          </button>

          {terrainData && (
            <div className="flex items-center gap-2">
              <button 
                disabled={exporting}
                onClick={() => {
                  setExportScale(1);
                  setExportTrigger(prev => prev + 1);
                  setExporting(true);
                }}
                className={`px-4 py-2 bg-emerald-600 hover:bg-emerald-500 rounded-full text-xs font-medium transition-all flex items-center gap-2 shadow-lg shadow-emerald-500/20 ${exporting ? 'opacity-50 cursor-not-allowed' : ''}`}
              >
                {exporting ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
                {exporting ? 'Exporting...' : 'Export HD'}
              </button>
              <button 
                disabled={exporting}
                onClick={() => {
                  setExportScale(10); // Aiming for 10x or max 12000px
                  setExportTrigger(prev => prev + 1);
                  setExporting(true);
                }}
                className={`px-4 py-2 bg-amber-600 hover:bg-amber-500 rounded-full text-xs font-medium transition-all flex items-center gap-2 shadow-lg shadow-amber-500/20 ${exporting ? 'opacity-50 cursor-not-allowed' : ''}`}
                title="Warning: High resolution export may take a few seconds and consume significant GPU memory."
              >
                {exporting ? <Loader2 size={14} className="animate-spin" /> : <Layers size={14} />}
                {exporting ? 'Rendering 12K...' : 'Super HD (12K)'}
              </button>
            </div>
          )}
          
          <input type="file" ref={elevationInputRef} onChange={(e) => processFiles(e.target.files?.[0], undefined)} accept=".tif,.tiff,.png,.jpg,.jpeg" className="hidden" />
          <input type="file" ref={imageryInputRef} onChange={(e) => processFiles(undefined, e.target.files?.[0])} accept=".tif,.tiff,.png,.jpg,.jpeg" className="hidden" />
        </div>
      </header>

      <main className="pt-24 px-6 pb-6 h-screen flex flex-col">
        <div className="flex-1 relative">
          <AnimatePresence mode="wait">
            {!terrainData && !loading && (
              <motion.div 
                key="empty-state"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                className="absolute inset-0 flex items-center justify-center"
              >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 w-full max-w-4xl">
                  <div 
                    onClick={() => elevationInputRef.current?.click()}
                    className="aspect-square border-2 border-dashed border-white/10 rounded-3xl flex flex-col items-center justify-center gap-4 bg-white/[0.02] hover:bg-white/[0.04] transition-all cursor-pointer group"
                  >
                    <div className="w-16 h-16 bg-white/5 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
                      <Mountain className="text-white/40 w-8 h-8" />
                    </div>
                    <div className="text-center">
                      <h3 className="text-lg font-medium">Elevation Data</h3>
                      <p className="text-white/30 text-xs mt-1">Upload DEM / Heightmap (TIF, PNG, JPG)</p>
                    </div>
                  </div>

                  <div 
                    onClick={() => imageryInputRef.current?.click()}
                    className="aspect-square border-2 border-dashed border-white/10 rounded-3xl flex flex-col items-center justify-center gap-4 bg-white/[0.02] hover:bg-white/[0.04] transition-all cursor-pointer group"
                  >
                    <div className="w-16 h-16 bg-white/5 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
                      <ImageIcon className="text-white/40 w-8 h-8" />
                    </div>
                    <div className="text-center">
                      <h3 className="text-lg font-medium">Satellite Imagery</h3>
                      <p className="text-white/30 text-xs mt-1">Upload RGB / Texture (TIF, PNG, JPG)</p>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}

            {loading && (
              <motion.div 
                key="loading-state"
                initial={{ opacity: 0 }} 
                animate={{ opacity: 1 }} 
                className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/40 backdrop-blur-sm z-10"
              >
                <Loader2 className="w-12 h-12 text-indigo-500 animate-spin" />
                <p className="text-lg font-light tracking-wide animate-pulse">Synthesizing Terrain...</p>
              </motion.div>
            )}

            {error && (
              <motion.div 
                key="error-state"
                initial={{ opacity: 0 }} 
                animate={{ opacity: 1 }} 
                className="absolute top-4 left-1/2 -translate-x-1/2 bg-red-500/20 border border-red-500/50 text-red-200 px-6 py-3 rounded-full text-sm backdrop-blur-md z-[60]"
              >
                {error}
              </motion.div>
            )}

            {terrainData && (
              <motion.div 
                key="viewer-state"
                initial={{ opacity: 0 }} 
                animate={{ opacity: 1 }} 
                className="w-full h-full relative"
              >
                <TerrainViewer 
                  elevationData={terrainData.elevation}
                  width={terrainData.width}
                  height={terrainData.height}
                  texture={terrainData.texture}
                  exaggeration={exaggeration}
                  waterEnabled={waterEnabled}
                  waterLevel={waterLevel}
                  exportTrigger={exportTrigger}
                  exportScale={exportScale}
                  onExportComplete={() => setExporting(false)}
                />

                <div className="absolute top-6 right-6 w-64 flex flex-col gap-4">
                  <div className="bg-black/60 backdrop-blur-xl p-5 rounded-2xl border border-white/10 shadow-2xl">
                    <h3 className="text-xs font-bold uppercase tracking-widest text-white/50 mb-6 flex items-center gap-2">
                      <Sliders size={14} />
                      Terrain Config
                    </h3>
                    
                    <div className="space-y-6">
                      <div>
                        <div className="flex justify-between text-[10px] mb-2 uppercase tracking-wider font-bold">
                          <span className="text-white/40">Height Scale</span>
                          <span className="text-indigo-400">{exaggeration.toFixed(3)}</span>
                        </div>
                        <input type="range" min="0.001" max="0.5" step="0.001" value={exaggeration} onChange={(e) => setExaggeration(parseFloat(e.target.value))} className="w-full h-1 bg-white/10 rounded-lg appearance-none cursor-pointer accent-indigo-500" />
                      </div>

                      <div className="pt-4 border-t border-white/5 space-y-4">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] uppercase tracking-wider font-bold text-white/40">Water Effect</span>
                          <button 
                            onClick={() => setWaterEnabled(!waterEnabled)}
                            className={`w-10 h-5 rounded-full transition-colors relative ${waterEnabled ? 'bg-indigo-500' : 'bg-white/10'}`}
                          >
                            <div className={`absolute top-1 w-3 h-3 rounded-full bg-white transition-all ${waterEnabled ? 'left-6' : 'left-1'}`} />
                          </button>
                        </div>

                        {waterEnabled && (
                          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }}>
                            <div className="flex justify-between text-[10px] mb-2 uppercase tracking-wider font-bold">
                              <span className="text-white/40">Water Level</span>
                              <span className="text-cyan-400">{waterLevel.toFixed(1)}m</span>
                            </div>
                            <input 
                              type="range" 
                              min={terrainData.minElevation} 
                              max={terrainData.maxElevation} 
                              step="0.1" 
                              value={waterLevel} 
                              onChange={(e) => setWaterLevel(parseFloat(e.target.value))} 
                              className="w-full h-1 bg-white/10 rounded-lg appearance-none cursor-pointer accent-cyan-500" 
                            />
                          </motion.div>
                        )}
                      </div>

                      <div className="space-y-2">
                        <div className="text-[10px] uppercase tracking-wider font-bold text-white/40">Active Layers</div>
                        <div className="flex flex-col gap-2">
                          <div className={`flex items-center justify-between p-2 rounded-lg border ${terrainData.elevationFile ? 'bg-indigo-500/10 border-indigo-500/30 text-indigo-200' : 'bg-white/5 border-white/10 text-white/30'}`}>
                            <div className="flex items-center gap-2 truncate">
                              <Mountain size={12} />
                              <span className="text-[10px] truncate">{terrainData.elevationFile || 'No Elevation'}</span>
                            </div>
                          </div>
                          <div className={`flex items-center justify-between p-2 rounded-lg border ${terrainData.imageryFile ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200' : 'bg-white/5 border-white/10 text-white/30'}`}>
                            <div className="flex items-center gap-2 truncate">
                              <ImageIcon size={12} />
                              <span className="text-[10px] truncate">{terrainData.imageryFile || 'No Imagery'}</span>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="pt-4 border-t border-white/5">
                        <button onClick={() => setTerrainData(null)} className="w-full py-2 bg-white/5 hover:bg-white/10 rounded-lg text-xs font-medium transition-colors">Reset Scene</button>
                      </div>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </main>
    </div>
  );
}


