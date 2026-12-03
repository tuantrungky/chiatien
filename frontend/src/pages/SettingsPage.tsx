import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowUpCircle,
  ArrowUpFromLine,
  Check,
  Copy,
  Database,
  DatabaseZap,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings as SettingsIcon,
  Shield,
  ShieldCheck,
  Trash2,
  Unlink,
  UserCheck,
  Users,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import {
  deleteAllowedEmail,
  fetchAllowedEmails,
  fetchClubInviteConfig,
  fetchEditors,
  fetchMembersPrivate,
  manageEditors,
  saveClubInviteConfig,
  syncAllowedEmailsFromMembersAndEditors,
  updateSettings,
  upsertAllowedEmail,
  upsertMember,
  type DbProviderMode,
} from '../services/api';
import { migrateMembersPrivateOnFirestore } from '../services/providers/firebaseProvider';
import {
  getActiveProviderDisplayName,
  getProviderCapabilities,
  setLocalProviderOverride,
  subscribeProviderMode,
} from '../services/providerRegistry';
import type { SyncMetaState, TableCountComparison } from '../services/providers/types';
import {
  compareFirebaseAndSheet,
  pullSheetToFirebase,
  pushFirebaseToSheet,
} from '../services/sync/manualSync';
import type { AllowedEmailRecord, Editor, EditorRole, Member, SettingsMap } from '../types';
import { VIETQR_BANKS } from '../utils/banks';
import { ResetAccountingModal } from '../components/settings/ResetAccountingModal';

interface SettingsPageProps {
  members: Member[];
  settings: SettingsMap;
  onRefreshAll: () => Promise<boolean>;
}

export function SettingsPage({ members, settings, onRefreshAll }: SettingsPageProps) {
  const { idToken, editor, isAdmin, getFreshIdToken, handleApiError } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();
  const [subTab, setSubTab] = useState<'MEMBERS' | 'SETTINGS' | 'EDITORS' | 'DATABASE'>(() => {
    const t = searchParams.get('tab');
    if (t === 'settings') return 'SETTINGS';
    if (t === 'editors') return 'EDITORS';
    if (t === 'database') return 'DATABASE';
    return 'MEMBERS';
  });
  const [memberSearch, setMemberSearch] = useState('');
  const [memberFilter, setMemberFilter] = useState<'ALL' | 'MAIN' | 'GUEST' | 'COUPLE'>('ALL');
  const [pairDependentId, setPairDependentId] = useState('');
  const [pairPayerId, setPairPayerId] = useState('');

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'members') setSubTab('MEMBERS');
    else if (t === 'settings') setSubTab('SETTINGS');
    else if (t === 'editors') setSubTab('EDITORS');
    else if (t === 'database' && isAdmin) setSubTab('DATABASE');
  }, [searchParams, isAdmin]);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Database & Sync state (ADMIN)
  const [capabilities, setCapabilities] = useState(() => getProviderCapabilities());
  const [syncLoading, setSyncLoading] = useState(false);
  const [syncProgressText, setSyncProgressText] = useState<string | null>(null);
  const [syncMeta, setSyncMeta] = useState<SyncMetaState | null>(null);
  const [sheetExportedAt, setSheetExportedAt] = useState<string>('');
  const [comparisons, setComparisons] = useState<TableCountComparison[]>([]);
  const [showResetModal, setShowResetModal] = useState(false);
  const [privateByMemberId, setPrivateByMemberId] = useState<
    Record<string, { phone: string; email: string }>
  >({});

  const loadMembersPrivate = useCallback(async () => {
    if (!idToken) return;
    try {
      const list = await fetchMembersPrivate(idToken);
      const map: Record<string, { phone: string; email: string }> = {};
      for (const item of list) {
        map[item.member_id] = { phone: item.phone || '', email: item.email || '' };
      }
      setPrivateByMemberId(map);
    } catch {
      // Ignore transient errors; public member fields still render
    }
  }, [idToken]);

  useEffect(() => {
    void loadMembersPrivate();
  }, [loadMembersPrivate, members]);

  useEffect(() => {
    return subscribeProviderMode(() => {
      setCapabilities(getProviderCapabilities());
    });
  }, []);

  // Member form state
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [mName, setMName] = useState('');
  const [mAliases, setMAliases] = useState('');
  const [mType, setMType] = useState<'MAIN' | 'GUEST'>('MAIN');
  const [mPhone, setMPhone] = useState('');
  const [mBankBin, setMBankBin] = useState('');
  const [mBankName, setMBankName] = useState('');
  const [mAccountNo, setMAccountNo] = useState('');
  const [mAccountName, setMAccountName] = useState('');
  const [mIsActive, setMIsActive] = useState(true);
  const [mIsTreasurer, setMIsTreasurer] = useState(false);
  const [mBillingPayerId, setMBillingPayerId] = useState('');
  const [showMemberForm, setShowMemberForm] = useState(false);

  const membersById = useMemo(
    () => new Map(members.map((m) => [m.member_id, m])),
    [members]
  );

  const dependentsByPayer = useMemo(() => {
    const map = new Map<string, Member[]>();
    for (const m of members) {
      const pId = String(m.billing_payer_id || '').trim();
      if (!pId || pId === m.member_id) continue;
      if (!map.has(pId)) map.set(pId, []);
      map.get(pId)!.push(m);
    }
    return map;
  }, [members]);

  const editingDependents = editingMemberId ? dependentsByPayer.get(editingMemberId) || [] : [];
  const eligibleBillingPayers = useMemo(
    () =>
      members.filter(
        (m) =>
          m.is_active &&
          m.member_id !== editingMemberId &&
          !String(m.billing_payer_id || '').trim()
      ),
    [members, editingMemberId]
  );

  // Settings form state
  const [clubName, setClubName] = useState(settings.club_name);
  const [guestFee, setGuestFee] = useState(String(settings.guest_fee));
  const [courtPrice, setCourtPrice] = useState(String(settings.court_price_per_hour || 0));
  const [shuttlePrice, setShuttlePrice] = useState(String(settings.shuttle_price || 0));
  const [shuttlesPerTube, setShuttlesPerTube] = useState(
    String(settings.shuttles_per_tube === 10 ? 10 : 12)
  );
  const [defaultCourts, setDefaultCourts] = useState(String(settings.default_court_count || 2));
  const [defaultHours, setDefaultHours] = useState(String(settings.default_play_hours || 1.5));
  const [roundingUnit, setRoundingUnit] = useState(String(settings.rounding_unit));
  const [transferPrefix, setTransferPrefix] = useState(settings.transfer_prefix);
  const [driveFolderId, setDriveFolderId] = useState(settings.drive_folder_id);

  // Editors & Club Security state
  const [editorsList, setEditorsList] = useState<Editor[]>([]);
  const [loadingEditors, setLoadingEditors] = useState(false);
  const [newEdEmail, setNewEdEmail] = useState('');
  const [newEdName, setNewEdName] = useState('');
  const [newEdRole, setNewEdRole] = useState<EditorRole>('EDITOR');

  const [allowedEmailsList, setAllowedEmailsList] = useState<AllowedEmailRecord[]>([]);
  const [loadingSecurity, setLoadingSecurity] = useState(false);
  const [newAllowEmail, setNewAllowEmail] = useState('');
  const [newAllowName, setNewAllowName] = useState('');
  const [inviteCodeInput, setInviteCodeInput] = useState('');
  const [inviteEnabled, setInviteEnabled] = useState(false);
  const [showInviteCode, setShowInviteCode] = useState(false);
  const [inviteUpdatedInfo, setInviteUpdatedInfo] = useState('');

  useEffect(() => {
    setClubName(settings.club_name);
    setGuestFee(String(settings.guest_fee));
    setCourtPrice(String(settings.court_price_per_hour || 0));
    setShuttlePrice(String(settings.shuttle_price || 0));
    setShuttlesPerTube(String(settings.shuttles_per_tube === 10 ? 10 : 12));
    setDefaultCourts(String(settings.default_court_count || 2));
    setDefaultHours(String(settings.default_play_hours || 1.5));
    setRoundingUnit(String(settings.rounding_unit));
    setTransferPrefix(settings.transfer_prefix);
    setDriveFolderId(settings.drive_folder_id);
  }, [settings]);

  const loadEditors = useCallback(async () => {
    if (!idToken) return;
    setLoadingEditors(true);
    try {
      const list = await fetchEditors(idToken);
      setEditorsList(list);
    } catch (err) {
      setErrorMsg(handleApiError(err));
    } finally {
      setLoadingEditors(false);
    }
  }, [idToken, handleApiError]);

  const loadClubSecurity = useCallback(async () => {
    if (!idToken || capabilities.active === 'gas') return;
    setLoadingSecurity(true);
    try {
      const [list, inviteCfg] = await Promise.all([
        fetchAllowedEmails(idToken),
        fetchClubInviteConfig(idToken),
      ]);
      setAllowedEmailsList(list);
      setInviteCodeInput(inviteCfg?.code || '');
      setInviteEnabled(Boolean(inviteCfg?.enabled));
      setInviteUpdatedInfo(
        inviteCfg?.updated_by
          ? `Cập nhật bởi ${inviteCfg.updated_by}`
          : ''
      );
    } catch {
      // Allow screen to continue gracefully if Firestore rules haven't been published yet
    } finally {
      setLoadingSecurity(false);
    }
  }, [idToken, capabilities.active]);

  useEffect(() => {
    if (subTab === 'EDITORS') {
      void loadEditors();
      void loadClubSecurity();
    }
  }, [subTab, loadEditors, loadClubSecurity]);

  const openNewMemberForm = () => {
    setEditingMemberId(null);
    setMName('');
    setMAliases('');
    setMType('MAIN');
    setMPhone('');
    setMBankBin('');
    setMBankName('');
    setMAccountNo('');
    setMAccountName('');
    setMIsActive(true);
    setMIsTreasurer(false);
    setMBillingPayerId('');
    setShowMemberForm(true);
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const openEditMemberForm = (m: Member) => {
    const priv = privateByMemberId[m.member_id];
    setEditingMemberId(m.member_id);
    setMName(m.name);
    setMAliases(m.aliases);
    setMType(m.type);
    setMPhone(priv?.phone ?? m.phone ?? '');
    setMBankBin(m.bank_bin);
    setMBankName(m.bank_name);
    setMAccountNo(m.account_no);
    setMAccountName(m.account_name);
    setMIsActive(m.is_active);
    setMIsTreasurer(m.member_id === settings.treasurer_member_id);
    setMBillingPayerId(m.billing_payer_id || '');
    setShowMemberForm(true);
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleSelectBank = (bin: string) => {
    setMBankBin(bin);
    const bank = VIETQR_BANKS.find((b) => b.bin === bin);
    if (bank) setMBankName(bank.name);
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!idToken || busy) return;
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const res = await upsertMember(idToken, {
        memberId: editingMemberId,
        name: mName,
        aliases: mAliases,
        type: mType,
        phone: mPhone,
        bankBin: mBankBin,
        bankName: mBankName,
        accountNo: mAccountNo,
        accountName: mAccountName,
        billingPayerId: editingDependents.length > 0 ? '' : mBillingPayerId,
        isActive: mIsActive,
      });

      if (mIsTreasurer && res.member.member_id !== settings.treasurer_member_id) {
        await updateSettings(idToken, {
          settings: { treasurer_member_id: res.member.member_id },
        });
      }

      setShowMemberForm(false);
      setSuccessMsg(`Đã lưu thông tin thành viên ${res.member.name}.`);
      toast.success(`Đã lưu thông tin thành viên ${res.member.name}.`);
      await Promise.all([onRefreshAll(), loadMembersPrivate()]);
    } catch (err) {
      setErrorMsg(handleApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUpgradeGuestToMain = async (m: Member) => {
    if (!idToken || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const priv = privateByMemberId[m.member_id];
      await upsertMember(idToken, {
        memberId: m.member_id,
        name: m.name,
        aliases: m.aliases,
        type: 'MAIN',
        phone: priv?.phone ?? m.phone ?? '',
        bankBin: m.bank_bin,
        bankName: m.bank_name,
        accountNo: m.account_no,
        accountName: m.account_name,
        billingPayerId: m.billing_payer_id || '',
        isActive: m.is_active,
      });
      setSuccessMsg(`Đã nâng cấp ${m.name} lên Thành viên chính!`);
      toast.success(`Đã nâng cấp ${m.name} lên Thành viên chính!`);
      await onRefreshAll();
    } catch (err) {
      setErrorMsg(handleApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleMemberActive = async (m: Member) => {
    if (!idToken || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await upsertMember(idToken, {
        memberId: m.member_id,
        name: m.name,
        type: m.type,
        billingPayerId: m.billing_payer_id || '',
        isActive: !m.is_active,
      });
      await onRefreshAll();
      toast.success(m.is_active ? `Đã ẩn ${m.name}.` : `Đã kích hoạt lại ${m.name}.`);
    } catch (err) {
      setErrorMsg(handleApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const pairedCouples = useMemo(
    () =>
      members
        .filter((m) => Boolean(String(m.billing_payer_id || '').trim()))
        .map((m) => ({
          dependent: m,
          payer: membersById.get(String(m.billing_payer_id || '').trim()),
        })),
    [members, membersById]
  );

  const eligibleToBeDependent = useMemo(
    () =>
      members
        .filter(
          (m) =>
            m.is_active &&
            (dependentsByPayer.get(m.member_id)?.length || 0) === 0
        )
        .sort((a, b) => a.name.localeCompare(b.name, 'vi')),
    [members, dependentsByPayer]
  );

  const eligibleQuickPayers = useMemo(
    () =>
      members
        .filter(
          (m) =>
            m.is_active &&
            m.member_id !== pairDependentId &&
            !String(m.billing_payer_id || '').trim()
        )
        .sort((a, b) => a.name.localeCompare(b.name, 'vi')),
    [members, pairDependentId]
  );

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return members.filter((m) => {
      if (memberFilter === 'MAIN' && m.type !== 'MAIN') return false;
      if (memberFilter === 'GUEST' && m.type !== 'GUEST') return false;
      if (
        memberFilter === 'COUPLE' &&
        !String(m.billing_payer_id || '').trim() &&
        (dependentsByPayer.get(m.member_id)?.length || 0) === 0
      ) {
        return false;
      }
      if (!q) return true;
      const priv = privateByMemberId[m.member_id];
      const hay = `${m.name} ${m.aliases} ${priv?.phone ?? m.phone ?? ''} ${priv?.email ?? m.email ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [members, memberSearch, memberFilter, dependentsByPayer, privateByMemberId]);

  const handleQuickPairCouple = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!idToken || busy) return;
    if (!pairDependentId || !pairPayerId || pairDependentId === pairPayerId) {
      toast.error('Vui lòng chọn 2 thành viên khác nhau để ghép cặp đôi.');
      return;
    }
    const target = membersById.get(pairDependentId);
    const payer = membersById.get(pairPayerId);
    if (!target || !payer) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const priv = privateByMemberId[target.member_id];
      await upsertMember(idToken, {
        memberId: target.member_id,
        name: target.name,
        aliases: target.aliases,
        type: target.type,
        phone: priv?.phone ?? target.phone ?? '',
        bankBin: target.bank_bin,
        bankName: target.bank_name,
        accountNo: target.account_no,
        accountName: target.account_name,
        billingPayerId: payer.member_id,
        isActive: target.is_active,
      });
      setPairDependentId('');
      setPairPayerId('');
      toast.success(`Đã ghép cặp đôi: ${payer.name} đóng gộp cho ${target.name}.`);
      await onRefreshAll();
    } catch (err) {
      setErrorMsg(handleApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleQuickUnpairCouple = async (dependent: Member) => {
    if (!idToken || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const priv = privateByMemberId[dependent.member_id];
      await upsertMember(idToken, {
        memberId: dependent.member_id,
        name: dependent.name,
        aliases: dependent.aliases,
        type: dependent.type,
        phone: priv?.phone ?? dependent.phone ?? '',
        bankBin: dependent.bank_bin,
        bankName: dependent.bank_name,
        accountNo: dependent.account_no,
        accountName: dependent.account_name,
        billingPayerId: '',
        isActive: dependent.is_active,
      });
      toast.success(`Đã gỡ ghép cặp đôi cho ${dependent.name}.`);
      await onRefreshAll();
    } catch (err) {
      setErrorMsg(handleApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!idToken || busy) return;
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await updateSettings(idToken, {
        settings: {
          club_name: clubName.trim(),
          guest_fee: Number(guestFee) || 50000,
          court_price_per_hour: Number(courtPrice) || 0,
          shuttle_price: Number(shuttlePrice) || 0,
          shuttles_per_tube: Number(shuttlesPerTube) === 10 ? 10 : 12,
          default_court_count: Number(defaultCourts) || 2,
          default_play_hours: Number(defaultHours) || 1.5,
          rounding_unit: Number(roundingUnit) || 1000,
          transfer_prefix: transferPrefix.trim() || 'CLN',
          drive_folder_id: driveFolderId.trim(),
        },
      });
      setSuccessMsg('Đã cập nhật cấu hình CLB.');
      toast.success('Đã cập nhật cấu hình CLB.');
      await onRefreshAll();
    } catch (err) {
      setErrorMsg(handleApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAddEditor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!idToken || !isAdmin || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const updated = await manageEditors(idToken, {
        operation: 'UPSERT',
        email: newEdEmail,
        name: newEdName || newEdEmail,
        role: newEdRole,
        isActive: true,
      });
      setEditorsList(updated);
      setNewEdEmail('');
      setNewEdName('');
      setSuccessMsg('Đã thêm/cập nhật quyền Editor.');
      toast.success('Đã thêm/cập nhật quyền Editor.');
    } catch (err) {
      setErrorMsg(handleApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteEditor = async (targetEmail: string) => {
    if (!idToken || !isAdmin || busy) return;
    if (!window.confirm(`Xóa quyền Editor của ${targetEmail}?`)) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const updated = await manageEditors(idToken, {
        operation: 'DELETE',
        email: targetEmail,
      });
      setEditorsList(updated);
      toast.success(`Đã xóa Editor ${targetEmail}.`);
    } catch (err) {
      setErrorMsg(handleApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveInviteConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = (await getFreshIdToken()) || idToken;
    if (!token || busy) return;
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const saved = await saveClubInviteConfig(token, {
        code: inviteCodeInput,
        enabled: inviteEnabled,
      });
      setInviteCodeInput(saved.code);
      setInviteEnabled(saved.enabled);
      setInviteUpdatedInfo(`Cập nhật bởi ${saved.updated_by}`);
      const msg = saved.enabled
        ? `Đã bật & lưu Mã mời CLB (${saved.code}).`
        : 'Đã tắt chế độ tự gia nhập bằng Mã mời CLB.';
      setSuccessMsg(msg);
      toast.success(msg);
    } catch (err) {
      setErrorMsg(handleApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyInviteCode = async () => {
    if (!inviteCodeInput.trim()) return;
    try {
      await navigator.clipboard.writeText(inviteCodeInput.trim());
      toast.success('Đã copy Mã mời CLB!');
    } catch {
      toast.info(`Mã mời CLB: ${inviteCodeInput.trim()}`);
    }
  };

  const handleGenerateRandomInvite = () => {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = new Uint8Array(8);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
    setInviteCodeInput(`CLB-${chars.slice(0, 4)}-${chars.slice(4, 8)}`);
    setInviteEnabled(true);
    setShowInviteCode(true);
  };

  const handleAddAllowedEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = (await getFreshIdToken()) || idToken;
    if (!token || busy) return;
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const updated = await upsertAllowedEmail(token, {
        email: newAllowEmail,
        name: newAllowName,
        isActive: true,
      });
      setAllowedEmailsList(updated);
      setNewAllowEmail('');
      setNewAllowName('');
      setSuccessMsg('Đã thêm email vào danh sách được xem App.');
      toast.success('Đã thêm email vào Whitelist.');
    } catch (err) {
      setErrorMsg(handleApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleAllowedEmail = async (row: AllowedEmailRecord) => {
    const token = (await getFreshIdToken()) || idToken;
    if (!token || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const updated = await upsertAllowedEmail(token, {
        email: row.email,
        name: row.name,
        isActive: !row.is_active,
      });
      setAllowedEmailsList(updated);
      toast.success(
        row.is_active ? `Đã tạm khóa ${row.email}.` : `Đã mở lại quyền xem cho ${row.email}.`
      );
    } catch (err) {
      setErrorMsg(handleApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAllowedEmail = async (email: string) => {
    const token = (await getFreshIdToken()) || idToken;
    if (!token || busy) return;
    if (!window.confirm(`Xóa ${email} khỏi danh sách được xem App?`)) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const updated = await deleteAllowedEmail(token, email);
      setAllowedEmailsList(updated);
      toast.success(`Đã xóa ${email} khỏi Whitelist.`);
    } catch (err) {
      setErrorMsg(handleApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSyncAllowedEmails = async () => {
    const token = (await getFreshIdToken()) || idToken;
    if (!token || busy) return;
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await syncAllowedEmailsFromMembersAndEditors(token);
      setAllowedEmailsList(res.list);
      const msg =
        res.added > 0
          ? `Đã đồng bộ thêm ${res.added} email mới vào Whitelist (tổng ${res.total} email).`
          : `Whitelist đã đầy đủ toàn bộ ${res.total} email từ Thành viên & Editor.`;
      setSuccessMsg(msg);
      toast.success(msg);
    } catch (err) {
      setErrorMsg(handleApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchProvider = async (nextOverride: DbProviderMode | null) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    const active = setLocalProviderOverride(nextOverride);
    setCapabilities(getProviderCapabilities());
    toast.info(`Đã chuyển nguồn dữ liệu sang ${getActiveProviderDisplayName(active)}.`);
    await onRefreshAll();
  };

  const handleCompareDatabases = async () => {
    if (!isAdmin || syncLoading) return;
    const token = (await getFreshIdToken()) || idToken;
    if (!token) {
      toast.error('Vui lòng đăng nhập lại bằng tài khoản Google ADMIN.');
      return;
    }
    setSyncLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setSyncProgressText('Đang đọc số lượng bản ghi từ Firebase & Google Sheets...');
    try {
      const res = await compareFirebaseAndSheet(token);
      setComparisons(res.comparisons);
      setSyncMeta(res.meta);
      setSheetExportedAt(res.sheetExportedAt);
      toast.success('Đã đối chiếu xong dữ liệu giữa Firebase và Google Sheets.');
    } catch (err) {
      setErrorMsg(handleApiError(err));
    } finally {
      setSyncLoading(false);
      setSyncProgressText(null);
    }
  };

  const handlePullSheetToFirebase = async () => {
    if (!isAdmin || syncLoading) return;
    if (
      !window.confirm(
        'Xác nhận KÉO dữ liệu từ Google Sheets sang Firebase?\n\nDữ liệu hiện tại trên Firestore sẽ được cập nhật khớp hoàn toàn với 10 tab trên Google Sheets (tự tách SĐT/Email sang members_private).'
      )
    ) {
      return;
    }
    const token = (await getFreshIdToken()) || idToken;
    if (!token || !editor?.email) return;
    setSyncLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await pullSheetToFirebase(token, editor.email, (msg) => {
        setSyncProgressText(msg);
      });
      const totalRows = Object.values(res.counts).reduce((s, n) => s + n, 0);
      setSuccessMsg(`Đã kéo thành công ${totalRows} bản ghi từ Google Sheets sang Cloud Firestore.`);
      toast.success('Kéo dữ liệu Sheet → Firebase thành công!');
      await onRefreshAll();
      await handleCompareDatabases();
    } catch (err) {
      setErrorMsg(handleApiError(err));
    } finally {
      setSyncLoading(false);
      setSyncProgressText(null);
    }
  };

  const handlePushFirebaseToSheet = async () => {
    if (!isAdmin || syncLoading) return;
    if (
      !window.confirm(
        'Xác nhận SAO LƯU dữ liệu từ Firebase sang Google Sheets?\n\nNội dung 10 tab trên Google Sheets sẽ được ghi đè theo bản mới nhất trên Cloud Firestore.'
      )
    ) {
      return;
    }
    const token = (await getFreshIdToken()) || idToken;
    if (!token || !editor?.email) return;
    setSyncLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await pushFirebaseToSheet(token, editor.email, (msg) => {
        setSyncProgressText(msg);
      });
      const totalRows = Object.values(res.importedCounts).reduce((s, n) => s + n, 0);
      setSuccessMsg(`Đã sao lưu thành công ${totalRows} bản ghi từ Firebase sang Google Sheets.`);
      toast.success('Đẩy dữ liệu Firebase → Sheet thành công!');
      await handleCompareDatabases();
    } catch (err) {
      setErrorMsg(handleApiError(err));
    } finally {
      setSyncLoading(false);
      setSyncProgressText(null);
    }
  };

  const handleMigratePrivacyOnFirestore = async () => {
    if (!isAdmin || syncLoading || !capabilities.firebaseReady) return;
    if (
      !window.confirm(
        'Xác nhận tách toàn bộ SĐT & Email từ collection members sang members_private trên Firestore?\n\nThao tác này an toàn (idempotent). Lưu ý: cần Publish file firebase/firestore.rules mới nhất trên Firebase Console trước khi chạy.'
      )
    ) {
      return;
    }
    const token = (await getFreshIdToken()) || idToken;
    if (!token || !editor?.email) return;
    setSyncLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setSyncProgressText('Đang tách SĐT & Email sang members_private trên Firestore...');
    try {
      const res = await migrateMembersPrivateOnFirestore(editor.email);
      setSuccessMsg(
        `Đã tách riêng tư xong (${res.migrated} bản ghi private, dọn ${res.cleaned} hồ sơ công khai). SĐT/Email đã được ẩn khỏi Viewer công khai.`
      );
      toast.success('Đã tách SĐT/Email sang vùng riêng tư!');
      await Promise.all([onRefreshAll(), loadMembersPrivate()]);
    } catch (err) {
      setErrorMsg(handleApiError(err));
    } finally {
      setSyncLoading(false);
      setSyncProgressText(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className={`grid gap-1 bg-slate-200/70 p-1 rounded-2xl ${isAdmin ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}>
        {[
          { id: 'MEMBERS' as const, label: 'Thành viên', icon: Users },
          { id: 'SETTINGS' as const, label: 'Đơn giá & Cài đặt', icon: SettingsIcon },
          { id: 'EDITORS' as const, label: 'Quyền & Bảo mật', icon: Shield },
          ...(isAdmin
            ? [{ id: 'DATABASE' as const, label: 'Database & Sync', icon: Database }]
            : []),
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setSubTab(t.id);
                setSearchParams({ tab: t.id.toLowerCase() }, { replace: true });
                setErrorMsg(null);
                setSuccessMsg(null);
              }}
              className={`flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                active ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{t.label}</span>
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 p-3 flex items-start gap-2 text-xs text-rose-700">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3 flex items-center gap-2 text-xs font-semibold text-emerald-800">
          <Check className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* TAB 1: THÀNH VIÊN */}
      {subTab === 'MEMBERS' && (
        <div className="space-y-3">
          {/* Card riêng hướng dẫn & thao tác nhanh Gộp cặp đôi */}
          <div
            className={`rounded-2xl border p-3.5 space-y-3 shadow-xs ${
              searchParams.get('focus') === 'couples'
                ? 'bg-violet-50/70 border-violet-300'
                : 'bg-white border-violet-200/80'
            }`}
          >
            <div className="flex items-start justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-violet-100 text-violet-700 flex items-center justify-center shrink-0">
                  <Link2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                    Ghép cặp đôi thanh toán gộp (1 người trả cho 2 người)
                  </h3>
                  <p className="text-[11px] text-slate-600">
                    Khi bật <strong>Gộp cặp đôi</strong> tại <em>Công nợ → Đối soát (1+2+3)</em>, 2
                    người ghép cặp tự động gộp thành 1 dòng tổng &amp; 1 mã VietQR duy nhất.
                  </p>
                </div>
              </div>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-100 text-violet-800 shrink-0">
                {pairedCouples.length} cặp đã ghép
              </span>
            </div>

            {pairedCouples.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {pairedCouples.map(({ dependent, payer }) => (
                  <div
                    key={dependent.member_id}
                    className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-xl bg-violet-50 border border-violet-200 text-xs text-violet-900"
                  >
                    <span>
                      <strong>{payer?.name || dependent.billing_payer_id}</strong> đóng gộp cho{' '}
                      <strong>{dependent.name}</strong>
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleQuickUnpairCouple(dependent)}
                      className="p-1 rounded-lg hover:bg-violet-200/70 text-violet-700 cursor-pointer disabled:opacity-50"
                      title={`Gỡ ghép cặp ${dependent.name}`}
                      aria-label={`Gỡ ghép cặp ${dependent.name}`}
                    >
                      <Unlink className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <form
              onSubmit={handleQuickPairCouple}
              className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 items-end pt-1"
            >
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                  1. Người được gộp (vd: Vợ/bạn)
                </label>
                <select
                  value={pairDependentId}
                  onChange={(e) => setPairDependentId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold"
                >
                  <option value="">-- Chọn người được gộp --</option>
                  {eligibleToBeDependent.map((m) => (
                    <option key={m.member_id} value={m.member_id}>
                      {m.name} ({m.type === 'MAIN' ? 'Chính' : 'Vãng lai'})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                  2. Người đóng chính (nhận chung 1 QR)
                </label>
                <select
                  value={pairPayerId}
                  onChange={(e) => setPairPayerId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold"
                >
                  <option value="">-- Chọn người trả tiền chính --</option>
                  {eligibleQuickPayers.map((m) => (
                    <option key={m.member_id} value={m.member_id}>
                      {m.name} ({m.type === 'MAIN' ? 'Chính' : 'Vãng lai'})
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                disabled={busy || !pairDependentId || !pairPayerId}
                className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Ghép cặp đôi</span>
              </button>
            </form>
          </div>

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-xs text-slate-500">
              Hiển thị <span className="font-bold text-slate-800">{filteredMembers.length}</span>/{members.length} thành viên
            </p>
            <button
              type="button"
              onClick={openNewMemberForm}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Thêm thành viên</span>
            </button>
          </div>

          {/* Tìm kiếm & Lọc thành viên */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="Tìm theo tên, biệt danh, SĐT hoặc email..."
                className="w-full rounded-xl border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
            <div className="flex items-center gap-1 flex-wrap">
              {(
                [
                  { id: 'ALL' as const, label: 'Tất cả' },
                  { id: 'MAIN' as const, label: 'Chính' },
                  { id: 'GUEST' as const, label: 'Vãng lai' },
                  { id: 'COUPLE' as const, label: 'Cặp đôi' },
                ]
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setMemberFilter(f.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer ${
                    memberFilter === f.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {showMemberForm && (
            <form
              onSubmit={handleSaveMember}
              className="bg-white rounded-2xl border border-emerald-300 p-4 space-y-3 shadow-sm"
            >
              <h3 className="text-sm font-bold text-slate-900">
                {editingMemberId ? 'Cập nhật thành viên' : 'Thêm thành viên mới'}
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Họ và tên *</label>
                  <input
                    type="text"
                    required
                    value={mName}
                    onChange={(e) => setMName(e.target.value)}
                    placeholder="VD: Thảo"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Loại thành viên</label>
                  <select
                    value={mType}
                    onChange={(e) => setMType(e.target.value as 'MAIN' | 'GUEST')}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                  >
                    <option value="MAIN">Thành viên chính (MAIN)</option>
                    <option value="GUEST">Vãng lai (GUEST)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Biệt danh (tìm nhanh)
                  </label>
                  <input
                    type="text"
                    value={mAliases}
                    onChange={(e) => setMAliases(e.target.value)}
                    placeholder="VD: Thảo, Thỏ"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Số điện thoại</label>
                  <input
                    type="text"
                    value={mPhone}
                    onChange={(e) => setMPhone(e.target.value)}
                    placeholder="0901234567"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Ngân hàng VietQR</label>
                  <select
                    value={mBankBin}
                    onChange={(e) => handleSelectBank(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                  >
                    <option value="">-- Chọn ngân hàng --</option>
                    {VIETQR_BANKS.map((b) => (
                      <option key={b.bin} value={b.bin}>
                        {b.name} ({b.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Số tài khoản</label>
                  <input
                    type="text"
                    value={mAccountNo}
                    onChange={(e) => setMAccountNo(e.target.value)}
                    placeholder="0123456789"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Tên chủ TK (không dấu)</label>
                  <input
                    type="text"
                    value={mAccountName}
                    onChange={(e) => setMAccountName(e.target.value.toUpperCase())}
                    placeholder="NGUYEN VAN A"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm uppercase"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Gộp thanh toán / Người đóng hộ (cặp đôi)
                </label>
                {editingDependents.length > 0 ? (
                  <div className="rounded-xl border border-violet-200 bg-violet-50/70 px-3 py-2 text-xs text-violet-900">
                    Đang đóng hộ cho{' '}
                    <strong>{editingDependents.map((d) => d.name).join(', ')}</strong> — hãy gỡ
                    liên kết của họ trước nếu muốn chuyển sang gộp qua người khác.
                  </div>
                ) : (
                  <select
                    value={mBillingPayerId}
                    onChange={(e) => setMBillingPayerId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                  >
                    <option value="">Tự thanh toán riêng (mặc định)</option>
                    {eligibleBillingPayers.map((opt) => (
                      <option key={opt.member_id} value={opt.member_id}>
                        {opt.name} ({opt.type === 'MAIN' ? 'Chính' : 'Vãng lai'})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-1">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mIsTreasurer}
                    onChange={(e) => setMIsTreasurer(e.target.checked)}
                    className="w-4 h-4 accent-emerald-600"
                  />
                  <span>Đặt làm Thủ quỹ mặc định</span>
                </label>

                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mIsActive}
                    onChange={(e) => setMIsActive(e.target.checked)}
                    className="w-4 h-4 accent-emerald-600"
                  />
                  <span>Đang hoạt động</span>
                </label>
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>Lưu thành viên</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowMemberForm(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Hủy
                </button>
              </div>
            </form>
          )}

          <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100 shadow-xs overflow-hidden">
            {filteredMembers.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-500">
                Không có thành viên nào khớp từ khóa hoặc bộ lọc hiện tại.
              </p>
            ) : (
              filteredMembers.map((m) => {
              const isTreasurer = m.member_id === settings.treasurer_member_id;
              const priv = privateByMemberId[m.member_id];
              const displayPhone = priv?.phone ?? m.phone ?? '';
              const displayEmail = priv?.email ?? m.email ?? '';
              const payerMember = m.billing_payer_id ? membersById.get(m.billing_payer_id) : undefined;
              const dependentList = dependentsByPayer.get(m.member_id) || [];
              return (
                <div
                  key={m.member_id}
                  className={`p-3.5 flex items-start justify-between gap-2 ${
                    !m.is_active ? 'opacity-55 bg-slate-50' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-bold text-slate-900">{m.name}</span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          m.type === 'MAIN'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {m.type === 'MAIN' ? 'Chính' : 'Vãng lai'}
                      </span>
                      {isTreasurer && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">
                          Thủ quỹ
                        </span>
                      )}
                      {payerMember && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-50 text-violet-700">
                          Gộp qua: {payerMember.name}
                        </span>
                      )}
                      {dependentList.length > 0 && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-50 text-violet-700">
                          Đóng hộ: {dependentList.map((d) => d.name).join(', ')}
                        </span>
                      )}
                    </div>
                    {displayPhone && (
                      <p className="text-[11px] text-slate-500 mt-0.5">SĐT: {displayPhone}</p>
                    )}
                    {displayEmail && (
                      <p className="text-[11px] text-slate-400">Email: {displayEmail}</p>
                    )}
                    {m.bank_name && m.account_no && (
                      <p className="text-[11px] text-slate-500">
                        {m.bank_name} • {m.account_no}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                    {m.type === 'GUEST' && m.is_active && (
                      <button
                        type="button"
                        onClick={() => void handleUpgradeGuestToMain(m)}
                        disabled={busy}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[11px] font-bold cursor-pointer"
                      >
                        <ArrowUpCircle className="w-3.5 h-3.5" />
                        <span>Lên Chính</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openEditMemberForm(m)}
                      className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                      title="Sửa"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleMemberActive(m)}
                      disabled={busy}
                      className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
                      title={m.is_active ? 'Ẩn thành viên' : 'Kích hoạt lại'}
                    >
                      {m.is_active ? <EyeOff className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              );
            }))}
          </div>
        </div>
      )}

      {/* TAB 2: ĐƠN GIÁ & CÀI ĐẶT */}
      {subTab === 'SETTINGS' && (
        <form
          onSubmit={handleSaveSettings}
          className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4 shadow-xs"
        >
          <h3 className="text-sm font-bold text-slate-900">Đơn giá Cầu lông &amp; Cấu hình CLB</h3>

          {/* Nhóm 1: Thông tin CLB & Nội dung VietQR */}
          <div className="rounded-xl bg-slate-50/70 border border-slate-200 p-3.5 space-y-3">
            <p className="text-xs font-bold text-slate-800">1. Thông tin CLB &amp; Nội dung VietQR</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Tên câu lạc bộ</label>
                <input
                  type="text"
                  value={clubName}
                  onChange={(e) => setClubName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Tiền tố nội dung VietQR
                </label>
                <input
                  type="text"
                  value={transferPrefix}
                  onChange={(e) => setTransferPrefix(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                />
              </div>
            </div>
          </div>

          {/* Nhóm 2: Đơn giá Sân, Phí & Quy ước Cầu */}
          <div className="rounded-xl bg-slate-50/70 border border-slate-200 p-3.5 space-y-3">
            <p className="text-xs font-bold text-slate-800">
              2. Đơn giá Sân, Phí &amp; Quy ước Cầu (10 / 12 cái/ống)
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Giá sân / giờ (đ)
                </label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  value={courtPrice}
                  onChange={(e) => setCourtPrice(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Giá 1 quả cầu (đ)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={shuttlePrice}
                  onChange={(e) => setShuttlePrice(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Số sân mặc định
                </label>
                <input
                  type="number"
                  min={1}
                  value={defaultCourts}
                  onChange={(e) => setDefaultCourts(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Số giờ mặc định
                </label>
                <input
                  type="number"
                  min={0.5}
                  step={0.5}
                  value={defaultHours}
                  onChange={(e) => setDefaultHours(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Số cái cầu / 1 ống
                </label>
                <select
                  value={shuttlesPerTube}
                  onChange={(e) => setShuttlesPerTube(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold"
                >
                  <option value="12">12 cái / ống (chuẩn)</option>
                  <option value="10">10 cái / ống</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Phí vãng lai mặc định (VND)
                </label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  value={guestFee}
                  onChange={(e) => setGuestFee(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Làm tròn chia tiền (VND)
                </label>
                <select
                  value={roundingUnit}
                  onChange={(e) => setRoundingUnit(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold"
                >
                  {!['1000', '500', '100', '5000', '10000'].includes(roundingUnit) && roundingUnit && (
                    <option value={roundingUnit}>
                      {roundingUnit}đ (Không chuẩn — nên đổi về 1.000đ)
                    </option>
                  )}
                  <option value="1000">1.000đ (Khuyên dùng)</option>
                  <option value="500">500đ</option>
                  <option value="100">100đ</option>
                  <option value="5000">5.000đ</option>
                  <option value="10000">10.000đ</option>
                </select>
              </div>
            </div>
          </div>

          {/* Nhóm 3: Lưu trữ hóa đơn Google Drive */}
          <div className="rounded-xl bg-slate-50/70 border border-slate-200 p-3.5 space-y-2">
            <p className="text-xs font-bold text-slate-800">3. Lưu trữ hóa đơn Google Drive</p>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                ROOT_DRIVE_FOLDER_ID (Lưu ảnh hóa đơn)
              </label>
              <input
                type="text"
                value={driveFolderId}
                onChange={(e) => setDriveFolderId(e.target.value)}
                placeholder="ID thư mục Google Drive"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-mono"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-60"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>Lưu cấu hình</span>
          </button>
        </form>
      )}

      {/* TAB 3: QUYỀN EDITORS */}
      {subTab === 'EDITORS' && (
        <div className="space-y-3">
          {isAdmin && (
            <form
              onSubmit={handleAddEditor}
              className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-xs"
            >
              <div>
                <h3 className="text-sm font-bold text-slate-900">Phân quyền tài khoản (Admin)</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  <strong>ADMIN</strong>: toàn quyền mọi module (lịch, công nợ, tài chính, cài đặt).{' '}
                  <strong>EDITOR</strong>: xem và thao tác đầy đủ trên <strong>Lịch tháng</strong> (lịch cố định, điểm danh &amp; ghi buổi, cầu phát sinh, buổi ăn nhậu).{' '}
                  <strong>Thành viên</strong> (tài khoản không có trong danh sách): chỉ xem toàn bộ trong <strong>Lịch tháng</strong> (không tạo/chỉnh sửa).
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="email"
                  required
                  value={newEdEmail}
                  onChange={(e) => setNewEdEmail(e.target.value)}
                  placeholder="email@gmail.com"
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  value={newEdName}
                  onChange={(e) => setNewEdName(e.target.value)}
                  placeholder="Tên hiển thị"
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
                <select
                  value={newEdRole}
                  onChange={(e) => setNewEdRole(e.target.value as EditorRole)}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                >
                  <option value="EDITOR">EDITOR (Lịch + Điểm danh &amp; Ghi buổi)</option>
                  <option value="ADMIN">ADMIN (Toàn quyền)</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                <Plus className="w-4 h-4" />
                <span>Thêm / Cập nhật quyền</span>
              </button>
            </form>
          )}

          <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100 shadow-xs overflow-hidden">
            {loadingEditors ? (
              <div className="p-6 text-center text-xs text-slate-500">Đang tải danh sách Editors...</div>
            ) : editorsList.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">Chưa có dữ liệu Editors.</div>
            ) : (
              editorsList.map((ed) => (
                <div key={ed.email} className="p-3.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-bold text-slate-900 truncate">{ed.name}</span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          ed.role === 'ADMIN'
                            ? 'bg-purple-100 text-purple-800'
                            : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {ed.role}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 truncate">{ed.email}</p>
                  </div>

                  {isAdmin && ed.email.toLowerCase() !== editor?.email.toLowerCase() && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteEditor(ed.email)}
                      disabled={busy}
                      className="p-2 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 cursor-pointer"
                      title="Xóa Editor"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          {capabilities.active === 'gas' ? (
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-800">
              Quản lý Whitelist email &amp; Mã mời CLB chỉ hoạt động khi đang kết nối backend{' '}
              <strong>Firebase</strong>.
            </div>
          ) : (
            <div className="space-y-4 pt-2">
              {/* CÁCH B: MÃ MỜI THÀNH VIÊN CLB */}
              <form
                onSubmit={(e) => void handleSaveInviteConfig(e)}
                className="bg-white rounded-2xl border border-emerald-200 p-4 space-y-3 shadow-xs"
              >
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                      <KeyRound className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        Cách B: Mã mời thành viên CLB (Tự kích hoạt 1 lần)
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        Thành viên mới đăng nhập Google lần đầu chỉ cần nhập đúng mã này là vào được app.
                      </p>
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none text-xs font-bold text-slate-700 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-xl">
                    <input
                      type="checkbox"
                      checked={inviteEnabled}
                      onChange={(e) => setInviteEnabled(e.target.checked)}
                      className="accent-emerald-600 w-4 h-4"
                    />
                    <span>{inviteEnabled ? 'Đang bật' : 'Đang tắt'}</span>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[200px]">
                    <input
                      type={showInviteCode ? 'text' : 'password'}
                      value={inviteCodeInput}
                      onChange={(e) => setInviteCodeInput(e.target.value)}
                      placeholder="Nhập mã mời bí mật (ít nhất 8 ký tự)"
                      className="w-full rounded-xl border border-slate-200 pl-3 pr-9 py-2 text-sm font-mono font-bold"
                    />
                    <button
                      type="button"
                      onClick={() => setShowInviteCode((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      title={showInviteCode ? 'Ẩn mã' : 'Hiện mã'}
                    >
                      {showInviteCode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleGenerateRandomInvite}
                    className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Tạo mã ngẫu nhiên
                  </button>

                  {inviteCodeInput.trim() && (
                    <button
                      type="button"
                      onClick={() => void handleCopyInviteCode()}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 text-xs font-bold cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy mã</span>
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Lưu mã mời</span>
                  </button>
                </div>

                <p className="text-[11px] text-slate-500">
                  Gửi mã này vào nhóm Zalo CLB. Nên tắt công tắc sau khi toàn bộ thành viên đã đăng nhập xong; khi có người mới có thể bật lại hoặc thêm trực tiếp ở Cách A.
                  {inviteUpdatedInfo ? ` (${inviteUpdatedInfo})` : ''}
                </p>
              </form>

              {/* CÁCH A: DANH SÁCH EMAIL ĐƯỢC XEM APP (WHITELIST) */}
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
                <div className="p-4 border-b border-slate-100 space-y-3">
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                        <ShieldCheck className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">
                          Cách A: Danh sách Email được xem App ({allowedEmailsList.length})
                        </h3>
                        <p className="text-[11px] text-slate-500">
                          Chỉ những email đang bật tại đây (hoặc Editor/Admin) mới được Firestore cho phép đọc dữ liệu CLB.
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleSyncAllowedEmails()}
                      disabled={busy || loadingSecurity}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingSecurity ? 'animate-spin' : ''}`} />
                      <span>Đồng bộ từ Thành viên &amp; Editor</span>
                    </button>
                  </div>

                  <form
                    onSubmit={(e) => void handleAddAllowedEmail(e)}
                    className="grid grid-cols-1 sm:grid-cols-3 gap-2"
                  >
                    <input
                      type="email"
                      required
                      value={newAllowEmail}
                      onChange={(e) => setNewAllowEmail(e.target.value)}
                      placeholder="member@gmail.com"
                      className="rounded-xl border border-slate-200 px-3 py-2 text-xs sm:text-sm"
                    />
                    <input
                      type="text"
                      value={newAllowName}
                      onChange={(e) => setNewAllowName(e.target.value)}
                      placeholder="Tên thành viên (không bắt buộc)"
                      className="rounded-xl border border-slate-200 px-3 py-2 text-xs sm:text-sm"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Thêm vào Whitelist</span>
                    </button>
                  </form>
                </div>

                {loadingSecurity ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Đang tải danh sách Whitelist...
                  </div>
                ) : allowedEmailsList.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 space-y-1">
                    <p>Chưa có email nào trong Whitelist.</p>
                    <p className="text-[11px] text-slate-400">
                      Bấm nút &ldquo;Đồng bộ từ Thành viên &amp; Editor&rdquo; ở trên để tự điền nhanh trước khi Publish Rules.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {allowedEmailsList.map((row) => (
                      <div
                        key={row.email}
                        className={`p-3.5 flex items-center justify-between gap-2 ${
                          row.is_active ? '' : 'bg-slate-50/80 opacity-70'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-sm font-bold text-slate-900 truncate">
                              {row.name || row.email}
                            </span>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                row.joined_via === 'INVITE_CODE'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : row.joined_via === 'SYNC'
                                  ? 'bg-sky-50 text-sky-700'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {row.joined_via === 'INVITE_CODE'
                                ? 'Qua mã mời'
                                : row.joined_via === 'SYNC'
                                ? 'Đồng bộ'
                                : 'Admin thêm'}
                            </span>
                            {!row.is_active && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">
                                Đã khóa
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 truncate">{row.email}</p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleToggleAllowedEmail(row)}
                            disabled={busy}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                              row.is_active
                                ? 'bg-amber-50 hover:bg-amber-100 text-amber-800'
                                : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {row.is_active ? 'Tạm khóa' : 'Mở lại'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteAllowedEmail(row.email)}
                            disabled={busy}
                            className="p-2 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 cursor-pointer"
                            title="Xóa khỏi Whitelist"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: DATABASE & ĐỒNG BỘ HYBRID (ADMIN) */}
      {subTab === 'DATABASE' && isAdmin && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Nguồn dữ liệu đang kết nối</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Mặc định hệ thống (.env):{' '}
                  <span className="font-semibold text-slate-800">
                    {getActiveProviderDisplayName(capabilities.envDefault)}
                  </span>
                </p>
              </div>
              <span
                className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                  capabilities.active === 'firebase'
                    ? 'bg-sky-100 text-sky-800'
                    : capabilities.active === 'gas'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                }`}
              >
                Đang dùng: {getActiveProviderDisplayName(capabilities.active)}
                {capabilities.override ? ' (Tạm đổi trên máy này)' : ''}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              {[
                { id: null, label: 'Theo .env', enabled: true },
                { id: 'firebase' as const, label: 'Firebase', enabled: capabilities.firebaseReady },
                { id: 'gas' as const, label: 'Google Sheets', enabled: capabilities.gasReady },
                ...(capabilities.mockAllowed
                  ? [{ id: 'mock' as const, label: 'Mock Demo', enabled: true }]
                  : []),
              ].map((opt) => {
                const isSelected = capabilities.override === opt.id;
                return (
                  <button
                    key={String(opt.id)}
                    type="button"
                    disabled={!opt.enabled || syncLoading}
                    onClick={() => void handleSwitchProvider(opt.id)}
                    className={`py-2 px-3 rounded-xl text-xs font-bold border transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      isSelected
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    {opt.label}
                    {!opt.enabled && ' (Chưa cấu hình)'}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-500">
              Lưu ý: Nút chuyển kết nối chỉ áp dụng cục bộ trên trình duyệt này để đối chiếu số liệu hoặc dự phòng khẩn cấp, không ảnh hưởng thành viên khác.
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Đồng bộ 2 chiều Firebase ↔ Google Sheets</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Chủ động kéo dữ liệu khi migrate hoặc đẩy bản sao lưu sang Google Sheets cuối tháng.
                </p>
              </div>
              <button
                type="button"
                disabled={syncLoading || !capabilities.firebaseReady || !capabilities.gasReady}
                onClick={() => void handleCompareDatabases()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncLoading ? 'animate-spin' : ''}`} />
                <span>So sánh dữ liệu</span>
              </button>
            </div>

            {syncProgressText && (
              <div className="rounded-xl bg-sky-50 border border-sky-200 p-3 flex items-center gap-2 text-xs font-medium text-sky-800">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>{syncProgressText}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={syncLoading || !capabilities.firebaseReady || !capabilities.gasReady}
                onClick={() => void handlePullSheetToFirebase()}
                className="flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50"
              >
                <ArrowDownToLine className="w-4 h-4" />
                <span>Pull: Google Sheet → Firebase</span>
              </button>
              <button
                type="button"
                disabled={syncLoading || !capabilities.firebaseReady || !capabilities.gasReady}
                onClick={() => void handlePushFirebaseToSheet()}
                className="flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50"
              >
                <ArrowUpFromLine className="w-4 h-4" />
                <span>Push: Firebase → Google Sheet</span>
              </button>
            </div>

            {capabilities.firebaseReady && (
              <div className="pt-1 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-slate-500">
                  Bảo mật riêng tư: tách SĐT &amp; Email sang <code className="font-mono">members_private</code> để ẩn khỏi Viewer.
                </p>
                <button
                  type="button"
                  disabled={syncLoading}
                  onClick={() => void handleMigratePrivacyOnFirestore()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  <Shield className="w-3.5 h-3.5" />
                  <span>Tách SĐT/Email sang vùng riêng tư</span>
                </button>
              </div>
            )}

            {syncMeta && (
              <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-4 gap-y-1 pt-1">
                <span>Pull gần nhất: {syncMeta.lastPullFromSheetAt || 'Chưa có'}</span>
                <span>Push gần nhất: {syncMeta.lastPushToSheetAt || 'Chưa có'}</span>
                {sheetExportedAt && <span>Sheet đọc lúc: {sheetExportedAt}</span>}
              </div>
            )}

            {comparisons.length > 0 && (
              <div className="overflow-x-auto border border-slate-200 rounded-xl mt-2">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="text-left px-3 py-2 font-bold">Bảng dữ liệu</th>
                      <th className="text-right px-3 py-2 font-bold">Firebase</th>
                      <th className="text-right px-3 py-2 font-bold">Google Sheet</th>
                      <th className="text-right px-3 py-2 font-bold">Chênh lệch</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {comparisons.map((row) => (
                      <tr key={row.table}>
                        <td className="px-3 py-2 font-medium text-slate-800">{row.label}</td>
                        <td className="px-3 py-2 text-right font-mono">{row.firebaseCount}</td>
                        <td className="px-3 py-2 text-right font-mono">{row.sheetCount}</td>
                        <td
                          className={`px-3 py-2 text-right font-mono font-bold ${
                            row.diff === 0 ? 'text-emerald-600' : 'text-amber-600'
                          }`}
                        >
                          {row.diff > 0 ? `+${row.diff}` : row.diff}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* ADMIN Danger Zone: Reset dữ liệu kế toán & Go-Live đầu kỳ */}
          <div className="rounded-2xl border-2 border-rose-200 bg-rose-50/50 p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="flex items-center gap-2 text-base font-bold text-rose-900">
                  <DatabaseZap className="h-5 w-5 text-rose-600" />
                  Vùng nguy hiểm (ADMIN): Reset dữ liệu kế toán & Chốt sổ Go-Live
                </h3>
                <p className="text-xs text-rose-800/90 max-w-2xl">
                  Dùng để xóa dữ liệu chạy thử (demo) hoặc dữ liệu sai lệch theo Ngày / Tháng / Quý /
                  Năm, hoặc xóa sạch toàn bộ sổ sách cũ để <strong>Go-Live đầu kỳ 01/2027</strong>{' '}
                  với số dư tiền mặt & tồn Kho cầu sạch. Thành viên, SĐT/TK, Cặp đôi, Editor và Cài
                  đặt CLB được giữ nguyên 100%.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowResetModal(true)}
                className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-rose-700 transition-colors"
              >
                <DatabaseZap className="h-4 w-4" />
                Mở công cụ Reset & Go-Live
              </button>
            </div>
          </div>
        </div>
      )}

      {isAdmin && (
        <ResetAccountingModal
          isOpen={showResetModal}
          onClose={() => setShowResetModal(false)}
          settings={settings}
          onCompleted={async () => {
            await onRefreshAll();
          }}
        />
      )}
    </div>
  );
}
