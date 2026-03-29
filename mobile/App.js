/**
 * TELE MANAS 2.0 — REACT NATIVE MOBILE APP
 * Screens: Home, Chat (ASMI), FindSaathi, SwaSamvaad, MoodTracker, Profile
 *
 * Setup:
 *   npx react-native init TeleManas2 --template react-native-template-typescript
 *   npm install @react-navigation/native @react-navigation/stack
 *   npm install react-native-voice  (voice input)
 *   npm install react-native-push-notification
 *   npm install @react-native-async-storage/async-storage
 *   npm install react-native-linear-gradient
 *   npm install axios react-native-encrypted-storage
 */

import React, { useEffect, useState, createContext, useContext } from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createStackNavigator }  from '@react-navigation/stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import EncryptedStorage from 'react-native-encrypted-storage';
import axios from 'axios';

const API_BASE = 'https://api.telemanas.gov.in';
const Stack    = createStackNavigator();
const Tab      = createBottomTabNavigator();

// ─── Auth Context ─────────────────────────────────────────────────────────────
const AuthContext = createContext(null);

export function useAuth() { return useContext(AuthContext); }

// ─── API Client (auto-attaches token) ─────────────────────────────────────────
const api = axios.create({ baseURL: API_BASE });
api.interceptors.request.use(async config => {
  const token = await EncryptedStorage.getItem('access_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});
api.interceptors.response.use(r => r, async error => {
  if (error.response?.status === 401) {
    const refresh = await EncryptedStorage.getItem('refresh_token');
    if (refresh) {
      const res = await axios.post(`${API_BASE}/api/auth/refresh`, { refresh_token: refresh });
      await EncryptedStorage.setItem('access_token', res.data.access_token);
      error.config.headers.Authorization = `Bearer ${res.data.access_token}`;
      return api(error.config);
    }
  }
  return Promise.reject(error);
});

// ─── Home Screen ──────────────────────────────────────────────────────────────
export function HomeScreen({ navigation }) {
  const [selectedMood, setMood] = useState(null);
  const moods = [
    { emoji: '😔', label: 'Sad',     value: 1 },
    { emoji: '😰', label: 'Anxious', value: 2 },
    { emoji: '😐', label: 'Okay',    value: 3 },
    { emoji: '🙂', label: 'Good',    value: 4 },
    { emoji: '😊', label: 'Great',   value: 5 },
  ];

  async function handleMoodSelect(mood) {
    setMood(mood.value);
    // Log mood to API
    try {
      await api.post('/api/users/mood', { mood: mood.value.toString() });
    } catch {}
    // Route based on mood
    if (mood.value <= 2) navigation.navigate('AskHelp', { pre_mood: mood.value });
  }

  return (
    <View style={styles.container}>
      <LinearGradient colors={['#0D2744','#1A5276']} style={styles.header}>
        <Text style={styles.greeting}>Namaste 🙏</Text>
        <Text style={styles.subtitle}>How are you feeling today?</Text>
      </LinearGradient>

      <View style={styles.moodRow}>
        {moods.map(m => (
          <TouchableOpacity key={m.value} style={[styles.moodBtn, selectedMood === m.value && styles.moodBtnActive]}
            onPress={() => handleMoodSelect(m)}>
            <Text style={styles.moodEmoji}>{m.emoji}</Text>
            <Text style={styles.moodLabel}>{m.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={styles.actionGrid}>
        <TouchableOpacity style={styles.primaryBtn} onPress={() => navigation.navigate('ASMIChat')}>
          <Text style={styles.primaryBtnText}>Talk to ASMI (AI) ›</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.secondaryBtn} onPress={() => navigation.navigate('FindSaathi')}>
          <Text style={styles.secondaryBtnText}>Connect to Saathi Listener</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.emergencyBtn} onPress={() => Linking.openURL('tel:14416')}>
          <Text style={styles.emergencyBtnText}>📞 Call 14416 Now</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.mantraBtn} onPress={() => navigation.navigate('SwaSamvaad')}>
          <Text style={styles.mantraBtnText}>🧘 My SwaSamvaad Mantra</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

// ─── ASMI Chat Screen ─────────────────────────────────────────────────────────
export function ASMIChatScreen({ route }) {
  const [messages, setMessages]   = useState([]);
  const [input, setInput]         = useState('');
  const [sessionId, setSessionId] = useState(null);
  const [listening, setListening] = useState(false);
  const [triggerMantra, setTriggerMantra] = useState(false);
  const [showEscalate, setShowEscalate]   = useState(false);

  useEffect(() => {
    startSession();
    // Initial ASMI greeting
    setMessages([{ role: 'assistant', content: 'Namaste! Main ASMI hoon. Aap kaise hain aaj? 🌿' }]);
  }, []);

  async function startSession() {
    const res = await api.post('/api/sessions', { channel: 'app_chat', language: 'hi' });
    setSessionId(res.data.id);
  }

  async function sendMessage() {
    if (!input.trim() || !sessionId) return;
    const userMsg = input.trim();
    setInput('');
    setMessages(prev => [...prev, { role: 'user', content: userMsg }]);

    try {
      const res = await api.post('/api/ai/chat', {
        session_id: sessionId,
        message:    userMsg,
        language:   'hi'
      });
      setMessages(prev => [...prev, { role: 'assistant', content: res.data.response }]);
      if (res.data.trigger_mantra)    setTriggerMantra(true);
      if (res.data.suggest_listener)  setShowEscalate(true);
      if (res.data.action === 'ESCALATE_CRISIS') setShowEscalate(true);
    } catch {
      setMessages(prev => [...prev, {
        role: 'assistant',
        content: 'Maafi kijiye, abhi thodi takneeki dikkat hai. Kripya 14416 par call karein.'
      }]);
    }
  }

  return (
    <View style={styles.chatContainer}>
      <FlatList
        data={messages}
        keyExtractor={(_, i) => i.toString()}
        renderItem={({ item }) => (
          <View style={[styles.bubble, item.role === 'user' ? styles.userBubble : styles.asmiBubble]}>
            <Text style={item.role === 'user' ? styles.userText : styles.asmiText}>{item.content}</Text>
          </View>
        )}
        contentContainerStyle={{ padding: 12, gap: 8 }}
      />

      {triggerMantra && <MantraTriggerCard onDismiss={() => setTriggerMantra(false)} />}
      {showEscalate  && <EscalateCard sessionId={sessionId} />}

      <View style={styles.inputRow}>
        <TouchableOpacity onPress={() => setListening(!listening)} style={styles.micBtn}>
          <Text>{listening ? '🔴' : '🎤'}</Text>
        </TouchableOpacity>
        <TextInput
          style={styles.textInput}
          value={input}
          onChangeText={setInput}
          placeholder="Type or speak…"
          placeholderTextColor="#888"
          multiline
        />
        <TouchableOpacity onPress={sendMessage} style={styles.sendBtn}>
          <Text style={styles.sendBtnText}>›</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

// ─── SwaSamvaad Screen ────────────────────────────────────────────────────────
export function SwaSamvaadScreen() {
  const [mantra, setMantra]   = useState(null);
  const [phase, setPhase]     = useState('load');  // load | breathe | practice | reflect
  const [preMood, setPreMood] = useState(null);
  const [streak, setStreak]   = useState(0);
  const [insight, setInsight] = useState(null);

  useEffect(() => {
    loadMantra();
  }, []);

  async function loadMantra() {
    const res = await api.get('/api/mantra/my');
    setMantra(res.data.mantra_text || 'I am Good.\nI am Better.\nI am Best.');
    setStreak(res.data.mantra_streak || 0);
    setPhase('choose_mood');
  }

  async function completePractice(postMood) {
    const res = await api.post('/api/mantra/practice', {
      pre_mood: preMood, post_mood: postMood,
      duration_sec: 60, triggered_by: 'manual'
    });
    setStreak(res.data.streak);
    setInsight(res.data.mood_lift_pct);
    setPhase('reflect');
  }

  if (phase === 'choose_mood') return <MoodSelector onSelect={m => { setPreMood(m); setPhase('breathe'); }} />;
  if (phase === 'breathe')     return <BreathingScreen mantra={mantra} onComplete={() => setPhase('reflect_mood')} />;
  if (phase === 'reflect_mood')return <MoodSelector onSelect={completePractice} label="How do you feel now?" />;

  return (
    <View style={styles.container}>
      <Text style={styles.streakText}>🔥 {streak}-day streak!</Text>
      {insight !== null && (
        <Text style={styles.insightText}>
          Your mood lifted by {insight > 0 ? `+${insight}` : insight}% today 📈
        </Text>
      )}
      <TouchableOpacity style={styles.primaryBtn} onPress={loadMantra}>
        <Text style={styles.primaryBtnText}>Practice Again</Text>
      </TouchableOpacity>
    </View>
  );
}

// ─── App Navigation ───────────────────────────────────────────────────────────
function MainTabs() {
  return (
    <Tab.Navigator screenOptions={{ tabBarActiveTintColor: '#1A3A5C' }}>
      <Tab.Screen name="Home"       component={HomeScreen}      options={{ tabBarIcon: () => <Text>🏠</Text> }} />
      <Tab.Screen name="Journey"    component={MoodTrackerScreen} options={{ tabBarIcon: () => <Text>📈</Text> }} />
      <Tab.Screen name="SwaSamvaad" component={SwaSamvaadScreen} options={{ tabBarIcon: () => <Text>🧘</Text> }} />
      <Tab.Screen name="Profile"    component={ProfileScreen}   options={{ tabBarIcon: () => <Text>👤</Text> }} />
    </Tab.Navigator>
  );
}

export default function App() {
  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerStyle: { backgroundColor: '#1A3A5C' }, headerTintColor: '#fff' }}>
        <Stack.Screen name="Login"       component={LoginScreen}      options={{ headerShown: false }} />
        <Stack.Screen name="Main"        component={MainTabs}         options={{ headerShown: false }} />
        <Stack.Screen name="ASMIChat"    component={ASMIChatScreen}   options={{ title: 'ASMI — Your Companion' }} />
        <Stack.Screen name="FindSaathi"  component={FindSaathiScreen} options={{ title: 'Find a Saathi Listener' }} />
        <Stack.Screen name="MantraWall"  component={MantraWallScreen} options={{ title: 'SwaSamvaad Community Wall' }} />
        <Stack.Screen name="AskHelp"     component={AskHelpScreen}    options={{ title: 'Get Support' }} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

// Styles (abbreviated — full styles in styles/global.ts)
const styles = {
  container:        { flex: 1, backgroundColor: '#fff' },
  header:           { padding: 24, paddingTop: 48 },
  greeting:         { color: '#fff', fontSize: 22, fontWeight: '600' },
  subtitle:         { color: '#B5D4F4', fontSize: 14, marginTop: 4 },
  moodRow:          { flexDirection: 'row', padding: 16, gap: 8, justifyContent: 'center' },
  moodBtn:          { flex: 1, alignItems: 'center', padding: 10, borderRadius: 10, borderWidth: 0.5, borderColor: '#ddd' },
  moodBtnActive:    { borderColor: '#1A3A5C', backgroundColor: '#E6F1FB' },
  moodEmoji:        { fontSize: 22 },
  moodLabel:        { fontSize: 9, marginTop: 4, color: '#555' },
  actionGrid:       { padding: 16, gap: 8 },
  primaryBtn:       { backgroundColor: '#1A3A5C', borderRadius: 25, padding: 14, alignItems: 'center' },
  primaryBtnText:   { color: '#fff', fontWeight: '600', fontSize: 14 },
  secondaryBtn:     { borderWidth: 1.5, borderColor: '#1A3A5C', borderRadius: 25, padding: 12, alignItems: 'center' },
  secondaryBtnText: { color: '#1A3A5C', fontSize: 13 },
  emergencyBtn:     { backgroundColor: '#C0392B', borderRadius: 25, padding: 14, alignItems: 'center' },
  emergencyBtnText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  mantraBtn:        { backgroundColor: '#EAF3DE', borderRadius: 25, padding: 12, alignItems: 'center' },
  mantraBtnText:    { color: '#27500A', fontSize: 13 },
  chatContainer:    { flex: 1, backgroundColor: '#F9F9F9' },
  bubble:           { maxWidth: '80%', padding: 10, borderRadius: 12 },
  userBubble:       { backgroundColor: '#1A3A5C', alignSelf: 'flex-end', borderBottomRightRadius: 2 },
  asmiBubble:       { backgroundColor: '#fff', alignSelf: 'flex-start', borderBottomLeftRadius: 2, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 4 },
  userText:         { color: '#fff', fontSize: 14 },
  asmiText:         { color: '#222', fontSize: 14 },
  inputRow:         { flexDirection: 'row', padding: 10, gap: 8, borderTopWidth: 0.5, borderColor: '#eee' },
  micBtn:           { padding: 10 },
  textInput:        { flex: 1, borderWidth: 0.5, borderColor: '#ccc', borderRadius: 20, padding: 10, fontSize: 14, maxHeight: 80 },
  sendBtn:          { backgroundColor: '#1A3A5C', borderRadius: 20, width: 40, alignItems: 'center', justifyContent: 'center' },
  sendBtnText:      { color: '#fff', fontSize: 22 },
  streakText:       { fontSize: 22, textAlign: 'center', margin: 20 },
  insightText:      { textAlign: 'center', color: '#555', marginBottom: 16 },
};
