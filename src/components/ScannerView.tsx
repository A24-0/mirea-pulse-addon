import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircleOutlined, ReloadOutlined, VideoCameraOutlined } from '@ant-design/icons';

interface CameraDevice {
  deviceId: string;
  label: string;
}

type CameraStatus = 'requesting' | 'active' | 'denied' | 'unsupported';

interface BarcodeDetectorLike {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
}

interface ScannerViewProps {
  isMobile?: boolean;
}

export const ScannerView: React.FC<ScannerViewProps> = ({ isMobile = false }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [status, setStatus] = useState<CameraStatus>('requesting');
  const [errorText, setErrorText] = useState<string>('');
  const [devices, setDevices] = useState<CameraDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [scannedValue, setScannedValue] = useState<string | null>(null);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(
    async (deviceId?: string) => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setStatus('unsupported');
        setErrorText('Браузер не поддерживает доступ к камере (getUserMedia).');
        return;
      }

      stopStream();
      setStatus('requesting');
      setErrorText('');

      try {
        const videoConstraints: MediaTrackConstraints = deviceId
          ? { deviceId: { exact: deviceId } }
          : { facingMode: { ideal: 'environment' } };

        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });

        streamRef.current = stream;

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }

        const allDevices = await navigator.mediaDevices.enumerateDevices();
        const videoInputs = allDevices
          .filter((d) => d.kind === 'videoinput')
          .map((d, idx) => ({
            deviceId: d.deviceId,
            label: d.label || `Камера ${idx + 1}`,
          }));

        setDevices(videoInputs);

        const activeTrack = stream.getVideoTracks()[0];
        const activeId = activeTrack?.getSettings?.().deviceId || videoInputs[0]?.deviceId || '';
        setSelectedDeviceId(activeId);
        setStatus('active');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Доступ к камере отклонён';
        setStatus('denied');
        setErrorText(msg);
      }
    },
    [stopStream]
  );

  useEffect(() => {
    void startCamera();
    return () => {
      stopStream();
    };
  }, [startCamera, stopStream]);

  useEffect(() => {
    if (status !== 'active') return;
    const DetectorCtor = (
      window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
      }
    ).BarcodeDetector;
    if (!DetectorCtor) return;

    let cancelled = false;
    const detector = new DetectorCtor({ formats: ['qr_code'] });

    const interval = window.setInterval(async () => {
      if (cancelled || !videoRef.current || videoRef.current.readyState < 2) return;
      try {
        const codes = await detector.detect(videoRef.current);
        if (codes.length > 0 && codes[0].rawValue) {
          setScannedValue(codes[0].rawValue);
        }
      } catch {
        // ignore
      }
    }, 600);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [status]);

  const handleCameraChange = (nextId: string) => {
    setSelectedDeviceId(nextId);
    void startCamera(nextId);
  };

  if (isMobile) {
    return (
      <div className="m-scanner-shell">
        <div className="m-scanner-top">
          <select
            className="pulse-select scanner-camera-select"
            value={selectedDeviceId}
            disabled={devices.length === 0}
            onChange={(e) => handleCameraChange(e.target.value)}
            aria-label="Выбор камеры"
          >
            {devices.length === 0 ? (
              <option value="">Камера не выбрана</option>
            ) : (
              devices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label}
                </option>
              ))
            )}
          </select>
        </div>

        <div className="m-scanner-viewport">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="scanner-video"
            style={{ display: status === 'active' ? 'block' : 'none' }}
          />
          {status === 'active' && (
            <div className="scanner-reticle" aria-hidden="true">
              <span className="scanner-corner tl" />
              <span className="scanner-corner tr" />
              <span className="scanner-corner bl" />
              <span className="scanner-corner br" />
            </div>
          )}
          {status !== 'active' && (
            <div className="scanner-overlay-msg">
              <VideoCameraOutlined style={{ fontSize: 32, color: '#1668dc', marginBottom: 10 }} />
              <div>
                {status === 'requesting'
                  ? 'Запрос доступа к камере…'
                  : 'Не удалось запустить камеру'}
              </div>
              {(status === 'denied' || status === 'unsupported') && (
                <button
                  type="button"
                  className="pulse-btn"
                  style={{ marginTop: 14 }}
                  onClick={() => void startCamera(selectedDeviceId || undefined)}
                >
                  <ReloadOutlined />
                  <span>Запросить камеру снова</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="scanner-card">
      <div className="scanner-top-band" />

      <div className="scanner-viewport">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="scanner-video"
          style={{ display: status === 'active' ? 'block' : 'none' }}
        />

        {status === 'active' && (
          <div className="scanner-reticle" aria-hidden="true">
            <span className="scanner-corner tl" />
            <span className="scanner-corner tr" />
            <span className="scanner-corner bl" />
            <span className="scanner-corner br" />
          </div>
        )}

        {status === 'requesting' && (
          <div className="scanner-overlay-msg">
            <VideoCameraOutlined style={{ fontSize: 32, color: '#1668dc', marginBottom: 10 }} />
            <div>Запрос доступа к камере…</div>
            <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.45)', marginTop: 6 }}>
              Подтвердите разрешение в окне браузера
            </div>
          </div>
        )}

        {(status === 'denied' || status === 'unsupported') && (
          <div className="scanner-overlay-msg">
            <VideoCameraOutlined
              style={{ fontSize: 32, color: 'rgba(255,255,255,0.45)', marginBottom: 10 }}
            />
            <div style={{ fontWeight: 500 }}>Не удалось запустить камеру</div>
            <div
              style={{
                fontSize: 12,
                color: 'rgba(255,255,255,0.45)',
                marginTop: 6,
                maxWidth: 380,
              }}
            >
              {errorText || 'Разрешите доступ к камере в настройках браузера и повторите попытку.'}
            </div>
            <button
              type="button"
              className="pulse-btn"
              style={{ marginTop: 14 }}
              onClick={() => void startCamera(selectedDeviceId || undefined)}
            >
              <ReloadOutlined />
              <span>Запросить камеру снова</span>
            </button>
          </div>
        )}

        {scannedValue && (
          <div className="scanner-result-toast">
            <CheckCircleOutlined style={{ color: '#49aa19', fontSize: 16 }} />
            <span>QR распознан: {scannedValue}</span>
          </div>
        )}
      </div>

      <div className="scanner-bottom-bar">
        <select
          className="pulse-select scanner-camera-select"
          value={selectedDeviceId}
          disabled={devices.length === 0}
          onChange={(e) => handleCameraChange(e.target.value)}
          aria-label="Выбор камеры"
        >
          {devices.length === 0 ? (
            <option value="">Камера не выбрана</option>
          ) : (
            devices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label}
              </option>
            ))
          )}
        </select>
      </div>
    </div>
  );
};
