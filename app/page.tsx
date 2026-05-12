'use client';

import React, { useEffect, useState, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Volume2, VolumeX, Maximize, Minimize, Info, Radio } from 'lucide-react';

// Utility to convert MIDI note to frequency
const midiToFreq = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

export default function PlaytronicaVisualizer() {
  const [midiAccess, setMidiAccess] = useState<any | null>(null);
  const [midiInputs, setMidiInputs] = useState<string[]>([]);
  const [activeNotes, setActiveNotes] = useState<Map<number, number>>(new Map()); // note -> velocity
  const [pitchBend, setPitchBend] = useState<number>(8192); // 0 to 16383, center is 8192
  
  const [soundEnabled, setSoundEnabled] = useState(false);
  const soundEnabledRef = useRef(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showUI, setShowUI] = useState(true);

  const containerRef = useRef<HTMLDivElement>(null);

  // Audio synthesis refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const oscillatorsRef = useRef<Map<number, OscillatorNode>>(new Map());
  const gainNodesRef = useRef<Map<number, GainNode>>(new Map());

  // Calculate overall intensity and average note for visuals
  const { intensity, averageNote } = React.useMemo(() => {
    if (activeNotes.size === 0) return { intensity: 0, averageNote: 40 };

    let maxVelocity = 0;
    let noteSum = 0;
    
    activeNotes.forEach((velocity, note) => {
      if (velocity > maxVelocity) maxVelocity = velocity;
      noteSum += note;
    });
    
    const normalizedBend = Math.abs(pitchBend - 8192) / 8192; // 0 to 1
    return {
      intensity: Math.min(1, (maxVelocity / 127) + (normalizedBend * 0.2)),
      averageNote: noteSum / activeNotes.size,
    };
  }, [activeNotes, pitchBend]);

  // Derived styling based on pitch (averageNote)
  // Shift hue from 0 (red, low pitch) to 60 (yellow, higher pitch)
  const hue = Math.max(0, Math.min(60, (averageNote - 40) * 1.5));
  const primaryColor = `hsl(${hue}, 100%, 50%)`;
  const brightColor = `hsl(${hue}, 100%, 60%)`;
  const darkColor = `hsl(${hue}, 100%, 25%)`;
  const ambientDarkColor = `hsl(${hue}, 100%, 5%)`;

  const toggleSound = useCallback(() => {
    if (!audioCtxRef.current) {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioContextClass) {
        audioCtxRef.current = new AudioContextClass();
        masterGainRef.current = audioCtxRef.current.createGain();
        masterGainRef.current.connect(audioCtxRef.current.destination);
        masterGainRef.current.gain.value = 0.5;
      }
    }
    if (audioCtxRef.current?.state === 'suspended') {
      audioCtxRef.current.resume();
    }
    const nextState = !soundEnabled;
    setSoundEnabled(nextState);
    soundEnabledRef.current = nextState;
  }, [soundEnabled]);

  const initAudioSilent = useCallback(() => {
    if (!audioCtxRef.current) {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioContextClass) {
        audioCtxRef.current = new AudioContextClass();
        masterGainRef.current = audioCtxRef.current.createGain();
        masterGainRef.current.connect(audioCtxRef.current.destination);
        masterGainRef.current.gain.value = 0.5;
      }
    }
    if (audioCtxRef.current?.state === 'suspended') {
      audioCtxRef.current.resume();
    }
  }, []);

  const playNote = useCallback((note: number, velocity: number) => {
    if (!audioCtxRef.current || !masterGainRef.current || !soundEnabledRef.current) return;

    const ctx = audioCtxRef.current;

    // Stop existing note to prevent overlapping oscillators
    if (oscillatorsRef.current.has(note)) {
      const oldOsc = oscillatorsRef.current.get(note);
      if (oldOsc) oldOsc.stop();
      oscillatorsRef.current.delete(note);
    }
    if (oscillatorsRef.current.has(note + 1000)) {
       const oldSub = oscillatorsRef.current.get(note + 1000);
       if (oldSub) oldSub.stop();
       oscillatorsRef.current.delete(note + 1000);
    }
    if (gainNodesRef.current.has(note)) {
      const oldGain = gainNodesRef.current.get(note);
      if (oldGain) oldGain.disconnect();
      gainNodesRef.current.delete(note);
    }

    // Create oscillator
    const osc = ctx.createOscillator();
    osc.type = 'sine'; // A smooth sine wave for TouchMe
    osc.frequency.setValueAtTime(midiToFreq(note), ctx.currentTime);

    // Create a sub-oscillator for more body
    const subOsc = ctx.createOscillator();
    subOsc.type = 'triangle';
    subOsc.frequency.setValueAtTime(midiToFreq(note) / 2, ctx.currentTime);

    // Create gain node for envelope
    const gainNode = ctx.createGain();
    const velocityNormalized = velocity / 127;
    
    // Attack
    gainNode.gain.setValueAtTime(0, ctx.currentTime);
    gainNode.gain.linearRampToValueAtTime(velocityNormalized * 0.5, ctx.currentTime + 0.1);

    osc.connect(gainNode);
    subOsc.connect(gainNode);
    gainNode.connect(masterGainRef.current);

    osc.start();
    subOsc.start();

    oscillatorsRef.current.set(note, osc);
    oscillatorsRef.current.set(note + 1000, subOsc); // offset key for sub
    gainNodesRef.current.set(note, gainNode);
  }, []);

  const stopNote = useCallback((note: number) => {
    if (!audioCtxRef.current) return;
    const ctx = audioCtxRef.current;

    const gainNode = gainNodesRef.current.get(note);
    if (gainNode) {
      const currentVal = Math.max(0.001, gainNode.gain.value);
      // Release
      gainNode.gain.cancelScheduledValues(ctx.currentTime);
      gainNode.gain.setValueAtTime(currentVal, ctx.currentTime);
      gainNode.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.5);

      const osc = oscillatorsRef.current.get(note);
      const subOsc = oscillatorsRef.current.get(note + 1000);
      
      if (osc) {
        osc.stop(ctx.currentTime + 0.5);
      }
      if (subOsc) {
        subOsc.stop(ctx.currentTime + 0.5);
      }
      
      oscillatorsRef.current.delete(note);
      oscillatorsRef.current.delete(note + 1000);
      gainNodesRef.current.delete(note);

      setTimeout(() => {
        gainNode.disconnect();
      }, 600);
    }
  }, []);

  // MIDI Message Handler
  const handleMidiMessage = useCallback((message: any) => {
    const data = message.data;
    const status = data[0];
    const cmd = status >> 4;
    
    // Note On
    if (cmd === 9) {
      const note = data[1];
      const velocity = data[2];
      
      if (velocity > 0) {
        setActiveNotes(prev => {
          const next = new Map(prev);
          next.set(note, velocity);
          return next;
        });
        playNote(note, velocity);
      } else {
        // Velocity 0 is Note Off
        setActiveNotes(prev => {
          const next = new Map(prev);
          next.delete(note);
          return next;
        });
        stopNote(note);
      }
    } 
    // Note Off
    else if (cmd === 8) {
      const note = data[1];
      setActiveNotes(prev => {
        const next = new Map(prev);
        next.delete(note);
        return next;
      });
      stopNote(note);
    }
    // Pitch Bend
    else if (cmd === 14) {
      const lsb = data[1];
      const msb = data[2];
      const bend = (msb << 7) | lsb;
      setPitchBend(bend);
    }
  }, [playNote, stopNote]);

  // Request MIDI Access
  useEffect(() => {
    if (navigator.requestMIDIAccess) {
      navigator.requestMIDIAccess({ sysex: false })
        .then((access) => {
          // Instead of storing the full access object right away if there are type conflicts, 
          // we can just stick to listening to the events.
          const updateInputs = () => {
            const inputs = Array.from(access.inputs.values());
            setMidiInputs(inputs.map((i: any) => i.name || 'Unknown Device'));
            
            inputs.forEach((input: any) => {
              input.onmidimessage = handleMidiMessage;
            });
          };

          updateInputs();

          access.onstatechange = (e) => {
            updateInputs();
          };
        })
        .catch(err => {
          console.error("MIDI access denied or unsupported", err);
        });
    }
  }, [handleMidiMessage]);

  // Fullscreen Handler
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen().catch(err => {
        console.error(`Error attempting to enable fullscreen: ${err.message}`);
      });
    } else {
      document.exitFullscreen();
    }
  };

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  // UI Auto-hide (hide after 3 seconds of inactivity)
  useEffect(() => {
    let timeout: NodeJS.Timeout;
    const resetTimer = () => {
      setShowUI(true);
      clearTimeout(timeout);
      timeout = setTimeout(() => setShowUI(false), 3000);
    };

    window.addEventListener('mousemove', resetTimer);
    window.addEventListener('touchstart', resetTimer);
    resetTimer();

    return () => {
      window.removeEventListener('mousemove', resetTimer);
      window.removeEventListener('touchstart', resetTimer);
      clearTimeout(timeout);
    };
  }, []);

  // Fallback testing via mouse/touch on the screen
  const handleTouchStart = (e: React.TouchEvent | React.MouseEvent) => {
    if (!midiInputs.length) {
      if (!soundEnabledRef.current) {
        toggleSound();
      }
      const fallbackNote = Math.floor(Math.random() * 24) + 48; // Random note between C3 and C5
      const fallbackVel = 100;
      setActiveNotes(prev => new Map(prev).set(fallbackNote, fallbackVel));
      // Small timeout to allow toggleSound to initialize Context for the first time
      setTimeout(() => playNote(fallbackNote, fallbackVel), 20);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent | React.MouseEvent) => {
    if (!midiInputs.length) {
      // Find the last played fallback note and stop it
      const notes = Array.from(activeNotes.keys());
      if (notes.length > 0) {
        const lastNote = notes[notes.length - 1];
        setActiveNotes(prev => {
          const next = new Map(prev);
          next.delete(lastNote);
          return next;
        });
        stopNote(lastNote);
      }
    }
  };

  return (
    <div 
      ref={containerRef}
      className="relative min-h-screen bg-canvas text-foreground overflow-hidden flex flex-col cursor-crosshair select-none font-sans"
      onMouseDown={handleTouchStart}
      onMouseUp={handleTouchEnd}
      onMouseLeave={handleTouchEnd}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Interactive Visualization Container */}
      <div className="flex-1 flex items-center justify-center relative w-full overflow-hidden bg-black">
        {/* Ambient background glow (dynamic color) */}
        <motion.div
           className="absolute pointer-events-none"
           style={{
             background: `radial-gradient(circle at center, ${darkColor} 0%, ${ambientDarkColor} 40%, #000000 70%)`,
             width: '150vw',
             height: '150vh',
             opacity: 0,
           }}
           animate={{
             opacity: intensity > 0 ? 0.8 + (intensity * 0.2) : 0,
           }}
           transition={{ duration: 0.2 }}
        />

        {/* The massive dynamic sun */}
        <motion.div
          className="absolute rounded-full pointer-events-none"
          style={{
             width: '45vh',
             height: '45vh',
          }}
          initial={{ scale: 0, filter: 'blur(10px)', opacity: 0 }}
          animate={{
             scale: intensity > 0 ? 0.5 + (intensity * 1) : 0,
             opacity: intensity > 0 ? 1 : 0,
             filter: intensity > 0 ? 'blur(0px)' : 'blur(10px)',
             boxShadow: intensity > 0 
                ? `0 0 150px 40px ${primaryColor}, inset 0 0 100px 20px #ffffff` 
                : `0 0 100px 20px ${darkColor}, inset 0 0 50px 10px ${primaryColor}`,
             backgroundColor: intensity > 0 ? brightColor : primaryColor,
          }}
          transition={{ type: 'spring', stiffness: 100, damping: 15 }}
        />

        {/* Scanline Texture overlay to give it that retro analog look like the reference */}
        <div 
          className="absolute inset-0 pointer-events-none opacity-40 mix-blend-multiply" 
          style={{ 
             background: 'repeating-linear-gradient(0deg, transparent, transparent 2px, #000 2px, #000 4px)',
             backgroundSize: '100% 4px'
          }} 
        />

        {/* Intense white-hot core on peak intensity */}
        <motion.div
          className="absolute rounded-full pointer-events-none"
          style={{
            background: '#ffffff',
            boxShadow: `0 0 60px 20px #ffffff, 0 0 120px 40px ${brightColor}`,
            width: '20vh',
            height: '20vh',
            opacity: 0,
            mixBlendMode: 'screen',
          }}
          initial={{ scale: 0, opacity: 0 }}
          animate={{
            scale: intensity > 0 ? 1 + (intensity * 2) : 0,
            opacity: intensity > 0.5 ? (intensity - 0.5) * 2 : 0, 
          }}
          transition={{ type: 'spring', stiffness: 150, damping: 12 }}
        />
      </div>

      {/* UI Overlay */}
      <AnimatePresence>
        {showUI && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 pointer-events-none flex flex-col justify-between"
          >
            {/* Top Bar matching Immersive UI header */}
            <header className="h-16 flex items-center justify-between px-8 border-b border-white/5 pointer-events-auto bg-canvas/40 backdrop-blur-sm">
              <div className="flex items-center space-x-4">
                <div className="w-8 h-8 bg-accent rounded-full flex items-center justify-center">
                  <div className="w-4 h-4 bg-black rounded-full" />
                </div>
                <span className="font-mono font-bold tracking-tighter text-xl">PLAYTRONICA <span className="font-light opacity-50">TOUCHME</span></span>
              </div>
              
              <div className="flex items-center space-x-6">
                {midiInputs.length > 0 ? (
                  <div className="flex items-center space-x-2">
                    <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
                    <span className="text-xs font-mono uppercase tracking-widest opacity-60">Connected: {midiInputs[0]}</span>
                  </div>
                ) : (
                  <div className="flex items-center space-x-2">
                    <div className="w-2 h-2 rounded-full bg-yellow-500" />
                    <span className="text-xs font-mono uppercase tracking-widest opacity-60 text-yellow-500">Wait for MIDI / Touch</span>
                  </div>
                )}
                <div className="h-4 w-[1px] bg-white/10" />
                <div className="flex gap-4">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSound();
                    }}
                    className="text-white/40 hover:text-accent transition-colors p-1"
                  >
                    {soundEnabled ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleFullscreen();
                    }}
                    className="text-white/40 hover:text-accent transition-colors p-1"
                  >
                    {isFullscreen ? <Minimize className="w-5 h-5" /> : <Maximize className="w-5 h-5" />}
                  </button>
                </div>
              </div>
            </header>
            
            {/* Footer Decorative */}
            <footer className="h-10 px-8 flex items-center justify-between text-[9px] font-mono text-white/20 pointer-events-auto">
              <div className="flex space-x-4">
                <span>SIGNAL: 12-BIT QUANTIZED</span>
              </div>
              <div>PHYSICAL COMPUTING INTERFACE — SYSTEM OPERATIONAL</div>
            </footer>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
