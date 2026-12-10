import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import { deleteDocument, fetchDocument, listDocuments, addSampleDocument } from './api';
import type { VerificationDocument } from './api';
import { Button, Heading, Panel, useTheme } from './ui';
import { stateAgencyDirectory } from './Benefits';

export function VerificationDocuments({ enabled }: { enabled: boolean }) {
  const { styles } = useTheme();
  const [resources, setResources] = useState(false);
  return <Panel>
    <Heading>Document vault</Heading>
    <Text style={styles.text}>A private place for pay stubs, scans, self-employment forms, and receipts. Nothing is sent to a benefits agency.</Text>
    {enabled && Platform.OS === 'web' ? <DocumentFiles /> :
      <Text style={styles.mute}>{enabled ? 'Open the protected web preview to manage document files.' :
        'File upload is off in this preview. Do not upload real records until storage and privacy controls are verified.'}</Text>}
    <Text style={styles.mute}>Keep the original copies. Check which documents your agency asks for before submitting anything.</Text>
    <Button text={resources ? 'Hide forms and agency links' : 'Show forms and agency links'}
      variant="line" onPress={() => setResources(!resources)} />
    {resources && <>
      <Text style={styles.label} accessibilityRole="link" onPress={() => void Linking.openURL(stateAgencyDirectory)}>
        Find your state Medicaid agency
      </Text>
      <Text style={styles.label} accessibilityRole="link" onPress={() => void Linking.openURL('https://idalink.idaho.gov/')}>
        Idaho benefits portal
      </Text>
      <Text style={styles.label} accessibilityRole="link" onPress={() => void Linking.openURL('https://healthandwelfare.idaho.gov/services-programs/medicaid-health/apply-medicaid')}>
        Idaho Medicaid forms and instructions
      </Text>
    </>}
  </Panel>;
}

function DocumentFiles() {
  const { styles } = useTheme();
  const [files, setFiles] = useState<VerificationDocument[]>([]);
  const [limit, setLimit] = useState(0);
  const [next, setNext] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<string>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const load = async (offset = 0) => {
    const result = await listDocuments(offset);
    setFiles((old) => offset ? [...old, ...result.documents] : result.documents);
    setLimit(result.max_bytes);
    setNext(result.next_offset ?? null);
  };
  const run = async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true); setNotice('');
    try { await action(); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not finish the request.'); }
    finally { setBusy(false); lock.current = false; }
  };
  useEffect(() => { void run(load); }, []);
  const upload = () => void run(async () => {
    await addSampleDocument();
    try { await load(); setNotice('Document saved.'); }
    catch { setNotice('Document saved. Refresh the list to see it.'); }
  });
  const download = (file: VerificationDocument) => void run(async () => {
    const content = await fetchDocument(file.id);
    const href = URL.createObjectURL(new Blob([content], { type: 'application/octet-stream' }));
    const link = document.createElement('a');
    link.download = file.filename;
    link.href = href;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10000);
  });
  return <>
    <Text style={styles.mute}>Test mode. Add a built-in sample PDF, then download or delete it. This preview does not accept personal documents.</Text>
    <View style={styles.row}>
      <Button text="Add sample PDF" disabled={busy || !limit} onPress={upload} />
      <Button text="Refresh documents" disabled={busy} variant="line" onPress={() => void run(load)} />
    </View>
    {notice && <Text accessibilityRole="alert" style={styles.text}>{notice}</Text>}
    {!busy && !!limit && !files.length && <Text style={styles.mute}>No documents uploaded.</Text>}
    {files.map((file) => <View key={file.id}>
      <Text style={styles.label}>{file.filename}</Text>
      <Text style={styles.mute}>{Math.ceil(file.size / 1024)} KiB · {file.created_at?.slice(0, 10)}</Text>
      <View style={styles.row}>
        <Button text="Download" variant="line" disabled={busy} onPress={() => download(file)} />
        {confirm === file.id ? <>
          <Button text="Confirm deletion" variant="danger" disabled={busy} onPress={() => void run(async () => {
            await deleteDocument(file.id); setConfirm(undefined);
            setFiles((old) => old.filter((item) => item.id !== file.id));
            try { await load(); setNotice('Document deleted.'); }
            catch { setNotice('Document deleted. Refresh the list if needed.'); }
          })} />
          <Button text="Cancel" variant="line" disabled={busy} onPress={() => setConfirm(undefined)} />
        </> : <Button text="Delete" variant="danger" disabled={busy} onPress={() => setConfirm(file.id)} />}
      </View>
    </View>)}
    {next != null && <Button text="Show more documents" variant="line" disabled={busy} onPress={() => void run(() => load(next))} />}
  </>;
}
