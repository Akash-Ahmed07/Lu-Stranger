import { useEffect, useState } from 'react';
import { Analytics } from '@vercel/analytics/react';
import { ChatWorkspace } from './components/ChatWorkspace';
import { InfoModal } from './components/InfoModal';
import { LandingCard } from './components/LandingCard';
import { PrivateRoomModal } from './components/PrivateRoomModal';
import { ReportModal } from './components/ReportModal';
import { RulesGateCard } from './components/RulesGateCard';
import { TopBarControls } from './components/TopBarControls';
import { useStrangerSocket } from './hooks/useStrangerSocket';
import type { AppScreen, InfoModalType, MatchScope } from './types/chat';

export default function App() {
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem('lu_strangers_theme') === 'dark';
    } catch {
      return false;
    }
  });

  const [screen, setScreen] = useState<AppScreen>('landing');
  const [scope, setScope] = useState<MatchScope>('campus');
  const [topic, setTopic] = useState<string>('');
  const [privateModalOpen, setPrivateModalOpen] = useState<boolean>(false);
  const [initialRoomCode, setInitialRoomCode] = useState<string>('');
  const [reportModalOpen, setReportModalOpen] = useState<boolean>(false);
  const [infoModal, setInfoModal] = useState<InfoModalType>(null);

  const socket = useStrangerSocket();

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('lu_strangers_theme', isDark ? 'dark' : 'light');
    } catch {
      // Storage unavailable
    }
  }, [isDark]);

  // Automatically switch to chat screen when a match is found (e.g. from private room invite)
  useEffect(() => {
    if (socket.chatPhase === 'connected' || socket.chatPhase === 'waiting') {
      setScreen('chat');
      setPrivateModalOpen(false);
    }
  }, [socket.chatPhase]);

  // Handle ?autostart=1 and ?room=CODE query parameters once on mount
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    const autostartParam = params.get('autostart');

    if (roomParam) {
      setInitialRoomCode(roomParam.toUpperCase().slice(0, 8));
      setPrivateModalOpen(true);
    } else if (autostartParam === '1') {
      setScreen('chat');
      socket.joinQueue('campus', '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAgreeAndStart = (selectedScope: MatchScope, selectedTopic: string) => {
    setScope(selectedScope);
    setTopic(selectedTopic);
    setScreen('chat');
    socket.joinQueue(selectedScope, selectedTopic);
  };

  const handleCancelSearch = () => {
    socket.leaveQueue();
    setScreen('landing');
  };

  const handleFindNew = () => {
    socket.joinQueue(scope, topic);
  };

  const handleBroadenSearch = () => {
    setScope('open');
    setTopic('');
    socket.joinQueue('open', '');
  };

  const handleBackHome = () => {
    socket.resetToIdle();
    setScreen('landing');
  };

  return (
    <div className="min-h-dvh dot-grid-canvas flex flex-col justify-between transition-colors duration-200">
      <header className="w-full px-4 sm:px-6 pt-3 flex items-center justify-end shrink-0">
        <TopBarControls
          isDark={isDark}
          onToggleTheme={() => setIsDark((prev) => !prev)}
          onOpenPrivateRoom={() => setPrivateModalOpen(true)}
        />
      </header>

      <main className="flex-1 px-4 py-4 flex items-center justify-center">
        {screen === 'landing' && (
          <LandingCard
            onlineCount={socket.onlineCount}
            wsStatus={socket.wsStatus}
            onStartClick={() => setScreen('rules')}
            onOpenPrivateRoom={() => setPrivateModalOpen(true)}
          />
        )}

        {screen === 'rules' && (
          <RulesGateCard
            initialScope={scope}
            initialTopic={topic}
            onBack={() => setScreen('landing')}
            onAgreeAndStart={handleAgreeAndStart}
            onOpenInfo={(type) => setInfoModal(type)}
          />
        )}

        {screen === 'chat' && (
          <ChatWorkspace
            wsStatus={socket.wsStatus}
            chatPhase={socket.chatPhase}
            activeMatch={socket.activeMatch}
            messages={socket.messages}
            partnerTyping={socket.partnerTyping}
            onlineCount={socket.onlineCount}
            selectedScope={scope}
            selectedTopic={topic}
            chatError={socket.chatError}
            reportConfirmation={socket.reportConfirmation}
            onCancelSearch={handleCancelSearch}
            onBroadenSearch={handleBroadenSearch}
            onSendMessage={socket.sendMessage}
            onSendTyping={socket.sendTyping}
            onLeaveChat={socket.leaveChat}
            onFindNew={handleFindNew}
            onBackHome={handleBackHome}
            onOpenReport={() => setReportModalOpen(true)}
            onDismissError={socket.clearChatError}
          />
        )}
      </main>

      {screen !== 'chat' && (
        <footer className="w-full px-4 pb-5 pt-2 flex items-center justify-center shrink-0">
          <nav
            aria-label="Footer navigation"
            className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-[#617871] dark:text-[#849b94]"
          >
            <button
              type="button"
              onClick={() => setInfoModal('help')}
              className="px-1.5 py-1 hover:text-[#0b3b2c] dark:hover:text-[#eef4f2] underline underline-offset-4 cursor-pointer"
            >
              Help
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setInfoModal('feedback')}
              className="px-1.5 py-1 hover:text-[#0b3b2c] dark:hover:text-[#eef4f2] underline underline-offset-4 cursor-pointer"
            >
              Feedback
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setInfoModal('updates')}
              className="px-1.5 py-1 hover:text-[#0b3b2c] dark:hover:text-[#eef4f2] underline underline-offset-4 cursor-pointer"
            >
              Updates
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setInfoModal('terms')}
              className="px-1.5 py-1 hover:text-[#0b3b2c] dark:hover:text-[#eef4f2] underline underline-offset-4 cursor-pointer"
            >
              Terms
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setInfoModal('privacy')}
              className="px-1.5 py-1 hover:text-[#0b3b2c] dark:hover:text-[#eef4f2] underline underline-offset-4 cursor-pointer"
            >
              Privacy
            </button>
          </nav>
        </footer>
      )}

      <PrivateRoomModal
        isOpen={privateModalOpen}
        privateCode={socket.privateCode}
        privateError={socket.privateError}
        initialJoinCode={initialRoomCode}
        onClose={() => setPrivateModalOpen(false)}
        onCreateRoom={socket.createPrivateRoom}
        onCancelRoom={socket.cancelPrivateRoom}
        onJoinRoom={socket.joinPrivateRoom}
        onClearError={socket.clearPrivateError}
      />

      <ReportModal
        isOpen={reportModalOpen}
        onClose={() => setReportModalOpen(false)}
        onSubmit={socket.reportChat}
      />

      <InfoModal type={infoModal} onClose={() => setInfoModal(null)} />
      <Analytics />
    </div>
  );
}
