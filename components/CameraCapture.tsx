"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { XIcon, ZapIcon } from "./icons";

/**
 * Full-screen camera that runs inside the page.
 *
 * Why: the plain <input capture> hands off to the phone's camera app. On Android,
 * the system often closes Chrome to free memory while that app is open, so the
 * photo never comes back ("couldn't complete previous operation due to low
 * memory"). Keeping the camera inside the page avoids that hand-off.
 */
export function CameraCapture({
  open,
  onClose,
  onPhoto,
  onFallback,
  maxSide = 1600,
}: {
  open: boolean;
  onClose: () => void;
  /** JPEG data URL, longest side at most maxSide. */
  onPhoto: (dataUrl: string) => void;
  /** Opens the phone's own camera app instead (when the in-page camera can't start). */
  onFallback: () => void;
  maxSide?: number;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [torch, setTorch] = useState<boolean | null>(null); // null = not supported

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setReady(false);
    setError(null);
    setTorch(null);
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("This browser can’t open the camera inside the app.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
        if (cancelled) return stream.getTracks().forEach((t) => t.stop());
        streamRef.current = stream;
        const video = videoRef.current!;
        video.srcObject = stream;
        await video.play().catch(() => {});
        const track = stream.getVideoTracks()[0];
        const caps = (track.getCapabilities?.() ?? {}) as { torch?: boolean };
        if (caps.torch) setTorch(false);
        setReady(true);
      } catch (e) {
        if (cancelled) return;
        const name = (e as { name?: string })?.name;
        setError(
          name === "NotAllowedError"
            ? "Camera is blocked for JobTrack. Allow it in your browser’s site settings, or use your phone’s camera app."
            : "Couldn’t start the camera.",
        );
      }
    })();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [open]);

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || torch === null) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
      setTorch(!torch);
    } catch {
      setTorch(null);
    }
  }

  function shoot() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/jpeg", 0.85);
    canvas.width = canvas.height = 0; // free the canvas memory right away
    onPhoto(url);
  }

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[80] flex flex-col bg-black text-white" role="dialog" aria-label="Camera">
      <div className="flex items-center justify-between p-3 pt-[max(12px,env(safe-area-inset-top))]">
        <button type="button" onClick={onClose} aria-label="Close camera" className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15">
          <XIcon size={24} />
        </button>
        {torch !== null && (
          <button
            type="button"
            onClick={toggleTorch}
            aria-label={torch ? "Turn flash off" : "Turn flash on"}
            aria-pressed={torch}
            className={`flex h-12 w-12 items-center justify-center rounded-full ${torch ? "bg-accent text-on-accent" : "bg-white/15"}`}
          >
            <ZapIcon size={22} />
          </button>
        )}
      </div>

      <div className="relative min-h-0 flex-1">
        <video ref={videoRef} playsInline muted autoPlay className="h-full w-full object-cover" data-testid="camera-video" />
        {ready && (
          <div className="pointer-events-none absolute inset-x-8 top-6 bottom-6 rounded-2xl border-2 border-white/60" aria-hidden="true" />
        )}
        {!ready && !error && <p className="absolute inset-0 flex items-center justify-center text-lg">Starting camera…</p>}
        {error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center">
            <p className="text-lg font-semibold">{error}</p>
            <button type="button" onClick={onFallback} className="min-h-[52px] rounded-xl bg-white px-5 font-bold text-ink">
              Use phone camera app
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-col items-center gap-2 p-5 pb-[max(20px,env(safe-area-inset-bottom))]">
        <p className="text-sm opacity-80">{ready ? "Fit the whole receipt in the frame" : " "}</p>
        <button
          type="button"
          onClick={shoot}
          disabled={!ready}
          aria-label="Capture receipt photo"
          className="h-20 w-20 rounded-full border-4 border-white bg-white/90 transition active:scale-95 disabled:opacity-40"
        />
      </div>
    </div>,
    document.body,
  );
}
