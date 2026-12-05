import React, { Suspense } from 'react';
import { WorkspaceMicroSurvey } from '../chat/WorkspaceTipsAndSurvey';
import { OfflineIndicator } from '../common/OfflineIndicator';
import { ToastContainer } from '../common/ToastContainer';
import { ExternalShareBridgeModal } from '../common/ExternalShareBridgeModal';
import { useAuthStore } from '../../stores/useAuthStore';
import type { useHitlApproval } from '../../hooks/useHitlApproval';
import type { AuthUser } from '../../types';

// বাংলা মন্তব্য: গ্লোবাল মোডাল, স্টেপ-আপ ২এফএ, HITL অ্যাপ্রুভাল, কমান্ড প্যালেট এবং টোস্ট/অফলাইন লেয়ার।

const PromptLibraryModal = React.lazy(() =>
  import('../user/PromptLibraryModal').then((m) => ({ default: m.PromptLibraryModal }))
);
const AuthPage = React.lazy(() =>
  import('../auth/AuthPage').then((m) => ({ default: m.AuthPage }))
);
const AdminAuthModal = React.lazy(() =>
  import('../admin/AdminAuthModal').then((m) => ({ default: m.AdminAuthModal }))
);
const AdminTwoFactorModal = React.lazy(() =>
  import('../admin/AdminTwoFactorModal').then((m) => ({ default: m.AdminTwoFactorModal }))
);
const HitlApprovalModal = React.lazy(() =>
  import('../admin/HitlApprovalModal').then((m) => ({ default: m.HitlApprovalModal }))
);
const ControlCenterSafetyGateModal = React.lazy(() =>
  import('../admin/ControlCenterSafetyGateModal').then((m) => ({
    default: m.ControlCenterSafetyGateModal,
  }))
);
const AppCommandPalette = React.lazy(() =>
  import('../AppCommandPalette').then((m) => ({ default: m.AppCommandPalette }))
);

interface AppGlobalModalsProps {
  isAdminAuthModalOpen: boolean;
  onCloseAdminAuthModal: () => void;
  isTwoFactorModalOpen: boolean;
  onCloseTwoFactorModal: () => void;
  isAuthorizedAdmin: boolean;
  isProjectAdmin: boolean;
  effectiveRole: 'admin' | 'user';
  userEmail: string;
  onGrantAdminSession: () => void;
  hitl: ReturnType<typeof useHitlApproval>;
  isPromptModalOpen: boolean;
  onClosePromptModal: () => void;
  onSelectPromptTemplate: (text: string) => void;
  isGuest: boolean;
  authModal: { open: boolean; reason?: string };
  onCloseAuthModal: () => void;
  onLoginSuccess: (user: AuthUser) => void;
  darkMode: boolean;
  totalUserMessages: number;
  isSurveyForceOpen: boolean;
  onCloseSurveyForceOpen: () => void;
  onSelectTab: (tab: string) => void;
}

export const AppGlobalModals: React.FC<AppGlobalModalsProps> = ({
  isAdminAuthModalOpen,
  onCloseAdminAuthModal,
  isTwoFactorModalOpen,
  onCloseTwoFactorModal,
  isAuthorizedAdmin,
  isProjectAdmin,
  effectiveRole,
  userEmail,
  onGrantAdminSession,
  hitl,
  isPromptModalOpen,
  onClosePromptModal,
  onSelectPromptTemplate,
  isGuest,
  authModal,
  onCloseAuthModal,
  onLoginSuccess,
  darkMode,
  totalUserMessages,
  isSurveyForceOpen,
  onCloseSurveyForceOpen,
  onSelectTab,
}) => {
  return (
    <>
      <Suspense fallback={null}>
        {isAdminAuthModalOpen && (
          <AdminAuthModal
            isOpen={isAdminAuthModalOpen}
            onClose={onCloseAdminAuthModal}
            onSuccess={() => {
              onCloseAdminAuthModal();
              onGrantAdminSession();
            }}
          />
        )}

        {isTwoFactorModalOpen && (
          <AdminTwoFactorModal
            isOpen={isTwoFactorModalOpen}
            isAdminEligible={isAuthorizedAdmin}
            onClose={onCloseTwoFactorModal}
            onSuccess={(newTrustedUntil) => {
              // বাংলা মন্তব্য: ২এফএ ট্রাস্ট টাইমস্ট্যাম্প কেবল মেমোরি স্টোরে রাখা হয়; ব্রাউজার localStorage-এ সংবেদনশীল ২এফএ ডেটা প্লেইনটেক্সটে সংরক্ষণ করা হয় না।
              const nextTrustedUntil =
                typeof newTrustedUntil === 'number' &&
                Number.isFinite(newTrustedUntil) &&
                newTrustedUntil > Date.now()
                  ? Math.trunc(newTrustedUntil)
                  : undefined;
              onCloseTwoFactorModal();
              useAuthStore.setState({
                ...(nextTrustedUntil !== undefined
                  ? { trustedBrowserUntil: nextTrustedUntil }
                  : {}),
                currentRole: 'admin',
              });
              onGrantAdminSession();
            }}
            userEmail={userEmail}
          />
        )}

        {hitl.activeRequest && (
          <HitlApprovalModal
            isOpen={Boolean(hitl.activeRequest)}
            request={hitl.activeRequest}
            onApprove={async (id) => {
              await hitl.approve(id);
            }}
            onReject={async (id, reason) => {
              await hitl.reject(id, reason);
            }}
            onClose={hitl.dismiss}
            isProcessing={hitl.isProcessing}
          />
        )}

        {isProjectAdmin && <ControlCenterSafetyGateModal />}

        {isPromptModalOpen && (
          <PromptLibraryModal
            isOpen={isPromptModalOpen}
            onClose={onClosePromptModal}
            onSelectTemplate={onSelectPromptTemplate}
          />
        )}

        {isGuest && authModal.open && (
          <AuthPage
            isModal
            authReason={authModal.reason}
            onClose={onCloseAuthModal}
            onLoginSuccess={onLoginSuccess}
            darkMode={darkMode}
          />
        )}
      </Suspense>

      {!isGuest && (
        <WorkspaceMicroSurvey
          totalUserMessages={totalUserMessages}
          userEmail={userEmail || undefined}
          forceOpen={isSurveyForceOpen}
          onCloseForceOpen={onCloseSurveyForceOpen}
        />
      )}

      <Suspense fallback={null}>
        <AppCommandPalette isAdmin={effectiveRole === 'admin'} onSelectTab={onSelectTab} />
      </Suspense>
      <ExternalShareBridgeModal
        isGuest={isGuest}
        onSendToChat={onSelectPromptTemplate}
        onSelectTab={onSelectTab}
      />
      <OfflineIndicator />
      <ToastContainer />
    </>
  );
};
