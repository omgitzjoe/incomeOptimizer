import { Linking, Text } from 'react-native';
import { Heading, Panel, useTheme } from './ui';
import { stateAgencyDirectory } from './Benefits';

export function DocumentResources() {
  const { styles } = useTheme();
  return <Panel>
    <Heading>Forms and documents</Heading>
    <Text style={styles.text}>Keep pay stubs, receipts, and completed forms on your device or in private storage you control. Income Optimizer doesn’t upload or store your documents.</Text>
    <Text style={styles.mute}>Keep a folder for each month, and check what your agency asks for before submitting anything.</Text>
    <Text style={styles.label} accessibilityRole="link" onPress={() => void Linking.openURL(stateAgencyDirectory)}>
      Find your state Medicaid agency
    </Text>
    <Text style={styles.label} accessibilityRole="link" onPress={() => void Linking.openURL('https://idalink.idaho.gov/')}>
      Idaho benefits portal
    </Text>
    <Text style={styles.label} accessibilityRole="link" onPress={() => void Linking.openURL('https://healthandwelfare.idaho.gov/services-programs/medicaid-health/apply-medicaid')}>
      Idaho Medicaid forms and instructions
    </Text>
  </Panel>;
}
