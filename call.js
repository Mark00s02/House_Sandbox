// Living-room video call: WebRTC full mesh, signaled through /signal (see server/signal.js).
// Screen sharing swaps the outgoing video track on every connection (no renegotiation needed).
// shortcut: STUN only, no TURN server, so some strict networks (corporate, some mobile carriers) won't connect.
const ICE = [{ urls: 'stun:stun.l.google.com:19302' }];

export const canShareScreen = () => !!navigator.mediaDevices?.getDisplayMedia;

export async function joinCall({ onPeer, onPeerLeft, onStatus, onLocal }) {
  const id = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  const peers = new Map(); // id -> { pc, remote: MediaStream, queued: [] }

  let local = null;
  try {
    local = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
  } catch {
    try { local = await navigator.mediaDevices.getUserMedia({ audio: true }); onStatus('No camera found, joining with audio only.'); }
    catch { onStatus('No camera or microphone allowed, you can still see and hear others.'); }
  }
  const audioTrack = local?.getAudioTracks()[0] ?? null;
  const camTrack = local?.getVideoTracks()[0] ?? null;
  let screen = null;
  const videoOut = () => screen?.getVideoTracks()[0] ?? camTrack;

  const send = (to, data) => fetch('/signal/send', { method: 'POST', body: JSON.stringify({ from: id, to, data }) }).catch(() => {});
  const videoSender = (pc) => pc.getTransceivers().find((t) => t.receiver.track.kind === 'video')?.sender;

  function connect(peer, initiator) {
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const entry = { pc, remote: new MediaStream(), queued: [] };
    peers.set(peer, entry);
    if (initiator) {
      // always offer a sending video slot, so a screen share can start later even without a camera
      pc.addTransceiver(audioTrack ?? 'audio', { direction: audioTrack ? 'sendrecv' : 'recvonly', streams: local ? [local] : [] });
      pc.addTransceiver(videoOut() ?? 'video', { direction: 'sendrecv' });
    }
    pc.onicecandidate = (e) => e.candidate && send(peer, { candidate: e.candidate });
    pc.ontrack = (e) => { entry.remote.addTrack(e.track); onPeer(peer, entry.remote); };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') drop(peer); };
    return entry;
  }
  function drop(peer) {
    peers.get(peer)?.pc.close();
    peers.delete(peer);
    onPeerLeft(peer);
  }
  // Candidates can overtake the offer/answer (separate POSTs), so hold them until the remote description is set.
  async function flush(entry) {
    for (const c of entry.queued.splice(0)) await entry.pc.addIceCandidate(c).catch(() => {});
  }

  const events = new EventSource(`/signal/events?id=${id}`);
  events.onerror = () => { if (events.readyState === EventSource.CLOSED) onStatus('Lost the call server. Is the site served with npm run dev or npm run serve?'); };
  events.onmessage = async (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'peers') {
      onStatus(msg.peers.length ? `Joining ${msg.peers.length} ${msg.peers.length === 1 ? 'person' : 'people'}…` : 'You are the first one here. Others join by clicking the living-room laptop.');
      // the newcomer calls everyone already here, so offers never collide
      for (const peer of msg.peers) {
        const { pc } = connect(peer, true);
        await pc.setLocalDescription(await pc.createOffer());
        send(peer, { sdp: pc.localDescription });
      }
    } else if (msg.type === 'joined') {
      onStatus('Someone joined.');
    } else if (msg.type === 'left') {
      drop(msg.id);
    } else if (msg.type === 'signal') {
      const { sdp, candidate } = msg.data;
      const entry = peers.get(msg.from) ?? connect(msg.from, false);
      if (sdp) {
        await entry.pc.setRemoteDescription(sdp);
        if (sdp.type === 'offer') {
          // answerer reuses the slots the offer created (pre-adding our own would duplicate them)
          for (const t of entry.pc.getTransceivers()) {
            const track = t.receiver.track.kind === 'audio' ? audioTrack : videoOut();
            t.direction = 'sendrecv';
            if (track) await t.sender.replaceTrack(track);
            if (local && t.receiver.track.kind === 'audio') t.sender.setStreams?.(local);
          }
          await entry.pc.setLocalDescription(await entry.pc.createAnswer());
          send(msg.from, { sdp: entry.pc.localDescription });
        }
        await flush(entry);
      } else if (candidate) {
        if (entry.pc.remoteDescription) await entry.pc.addIceCandidate(candidate).catch(() => {});
        else entry.queued.push(candidate);
      }
    }
  };

  async function setVideo(track) {
    await Promise.all([...peers.values()].map(({ pc }) => videoSender(pc)?.replaceTrack(track)));
  }
  async function stopShare() {
    if (!screen) return;
    screen.getTracks().forEach((t) => t.stop());
    screen = null;
    await setVideo(camTrack);
    onLocal(local, false);
  }

  return {
    local,
    get sharing() { return !!screen; },
    toggle(kind) {
      const tracks = local?.getTracks().filter((t) => t.kind === kind) ?? [];
      tracks.forEach((t) => (t.enabled = !t.enabled));
      return tracks[0]?.enabled ?? false;
    },
    async share() {
      if (screen) return stopShare();
      screen = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const track = screen.getVideoTracks()[0];
      track.onended = stopShare; // the browser's own "Stop sharing" bar
      await setVideo(track);
      onLocal(screen, true);
    },
    leave() {
      events.close();
      screen?.getTracks().forEach((t) => t.stop());
      for (const peer of [...peers.keys()]) drop(peer);
      local?.getTracks().forEach((t) => t.stop());
    },
  };
}
