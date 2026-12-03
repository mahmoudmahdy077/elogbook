import { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Linking,
} from 'react-native';
import { router } from 'expo-router';
import { supabase } from '../lib/supabase';
import { clearBiometricAuthCache } from '../lib/biometric-auth';
import { clinicalTokens } from '@elogbook/shared';
import { mobileApiBase } from '../lib/mobile-api';
import { useTheme } from '../lib/theme';
import { paletteFor } from '../lib/ui/screen-theme';

type AuthMode = 'login' | 'signup';

export default function LoginScreen() {
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signupSuccess, setSignupSuccess] = useState(false);

  // Check for existing session on mount
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) {
        clearBiometricAuthCache();
        router.replace('/(tabs)');
      }
    });
  }, []);

  const isValidEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

  const validate = (): string | null => {
    const trimmed = email.trim();
    if (!trimmed || !isValidEmail(trimmed)) {
      return 'Please enter a valid email address.';
    }
    if (password.length < 6) {
      return 'Password must be at least 6 characters.';
    }
    if (mode === 'signup' && password !== confirmPassword) {
      return 'Passwords do not match.';
    }
    return null;
  };

  const handleSubmit = async () => {
    setError(null);
    setSignupSuccess(false);

    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }

    setLoading(true);

    if (mode === 'login') {
      const { error: authError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      setLoading(false);

      if (authError) {
        setError(authError.message);
        return;
      }

      // Clear biometric cache on fresh login
      clearBiometricAuthCache();
      router.replace('/(tabs)');
    } else {
      const { error: signUpError } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        // handle_new_user reads these into profiles + user_metadata; without
        // them self-signups default to role 'resident' + email as the name.
        options: {
          data: {
            role: 'resident',
            full_name: email.trim().split('@')[0],
          },
        },
      });

      setLoading(false);

      if (signUpError) {
        setError(signUpError.message);
        return;
      }

      // Show success and switch to login mode
      setSignupSuccess(true);
      setMode('login');
      setPassword('');
      setConfirmPassword('');
    }
  };

  const toggleMode = () => {
    setError(null);
    setSignupSuccess(false);
    setPassword('');
    setConfirmPassword('');
    setMode((prev) => (prev === 'login' ? 'signup' : 'login'));
  };

  const { mode: themeMode } = useTheme();
  const p = paletteFor(themeMode);
  const labelStyle = {
    fontFamily: clinicalTokens.fonts.body,
    fontSize: 12,
    fontWeight: '500' as const,
    color: p.quiet,
    marginBottom: 6,
  };
  const fieldStyle = {
    backgroundColor: p.input,
    borderColor: p.ruleStrong,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 16,
    fontFamily: clinicalTokens.fonts.body,
    color: p.ink,
  };

  return (
    <KeyboardAvoidingView
      className="flex-1"
      style={{ backgroundColor: p.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingHorizontal: 20, paddingVertical: 32 }}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ marginBottom: 26 }}>
          <Text
            style={{
              fontFamily: clinicalTokens.fonts.heading,
              fontSize: 30,
              fontWeight: '700',
              letterSpacing: -0.6,
              color: p.ink,
            }}
          >
            E-Logbook
          </Text>
          <Text
            style={{
              fontFamily: clinicalTokens.fonts.body,
              fontSize: 15,
              lineHeight: 22,
              color: p.muted,
              marginTop: 6,
              maxWidth: 300,
            }}
          >
            A surgical logbook for residents and their programmes.
          </Text>
        </View>

        <View
          style={{
            backgroundColor: p.sheet,
            borderColor: p.rule,
            borderWidth: 1,
            borderRadius: 18,
            padding: 18,
          }}
        >
          <Text
            style={{
              fontFamily: clinicalTokens.fonts.heading,
              fontSize: 20,
              fontWeight: '600',
              color: p.ink,
            }}
          >
            {mode === 'login' ? 'Sign in' : 'Create account'}
          </Text>
          <Text
            style={{
              fontFamily: clinicalTokens.fonts.body,
              fontSize: 13,
              lineHeight: 19,
              color: p.muted,
              marginTop: 4,
              marginBottom: 16,
            }}
          >
            {mode === 'login'
              ? 'Use the account your institution gave you.'
              : 'Your programme reviews the registration before first use.'}
          </Text>

          {error && (
            <View
              style={{
                backgroundColor: p.dangerSoft,
                borderColor: p.dangerSoft,
                borderWidth: 1,
                borderRadius: 10,
                paddingHorizontal: 12,
                paddingVertical: 10,
                marginBottom: 12,
              }}
            >
              <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 13, lineHeight: 19, color: p.danger }}>
                {error}
              </Text>
            </View>
          )}

          {signupSuccess && (
            <View
              style={{
                backgroundColor: p.successSoft,
                borderColor: p.successSoft,
                borderWidth: 1,
                borderRadius: 10,
                paddingHorizontal: 12,
                paddingVertical: 10,
                marginBottom: 12,
              }}
            >
              <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 13, lineHeight: 19, color: p.success }}>
                Account created. Check your email for the confirmation link, then sign in.
              </Text>
            </View>
          )}

          <View style={{ marginBottom: 14 }}>
            <Text style={labelStyle}>Email</Text>
            <TextInput
              style={fieldStyle}
              placeholder="surgical.resident@hospital.com"
              placeholderTextColor={p.quiet}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              value={email}
              onChangeText={(text) => {
                setEmail(text);
                setError(null);
                setSignupSuccess(false);
              }}
              accessibilityLabel="Email address"
            />
          </View>

          <View>
            <Text style={labelStyle}>Password</Text>
            <TextInput
              style={fieldStyle}
              placeholder={mode === 'login' ? 'Your password' : 'At least 6 characters'}
              placeholderTextColor={p.quiet}
              secureTextEntry
              autoCapitalize="none"
              autoComplete={mode === 'login' ? 'password' : 'new-password'}
              value={password}
              onChangeText={(text) => {
                setPassword(text);
                setError(null);
              }}
              accessibilityLabel="Password"
            />
            {mode === 'login' && (
              <TouchableOpacity
                onPress={() => void Linking.openURL(`${mobileApiBase()}/reset-password`)}
                accessibilityRole="link"
                accessibilityLabel="Forgot password"
                style={{ alignSelf: 'flex-end', marginTop: 4, minHeight: 36, justifyContent: 'center' }}
              >
                <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 13, color: p.accentText }}>
                  Forgot password?
                </Text>
              </TouchableOpacity>
            )}
          </View>

          {mode === 'signup' && (
            <View style={{ marginTop: 12 }}>
              <Text style={labelStyle}>Confirm password</Text>
              <TextInput
                style={fieldStyle}
                placeholder="Re-enter the password"
                placeholderTextColor={p.quiet}
                secureTextEntry
                autoCapitalize="none"
                autoComplete="new-password"
                value={confirmPassword}
                onChangeText={(text) => {
                  setConfirmPassword(text);
                  setError(null);
                }}
                accessibilityLabel="Confirm password"
              />
            </View>
          )}

          <TouchableOpacity
            style={{
              backgroundColor: p.accent,
              borderRadius: 12,
              minHeight: 50,
              alignItems: 'center',
              justifyContent: 'center',
              marginTop: 14,
              opacity: loading ? 0.6 : 1,
            }}
            onPress={handleSubmit}
            disabled={loading}
            accessibilityLabel={mode === 'login' ? 'Sign in' : 'Create account'}
            accessibilityRole="button"
          >
            {loading ? (
              <ActivityIndicator color={p.onAccent} />
            ) : (
              <Text
                style={{
                  fontFamily: clinicalTokens.fonts.heading,
                  fontWeight: '600',
                  fontSize: 16,
                  color: p.onAccent,
                }}
              >
                {mode === 'login' ? 'Sign in' : 'Create account'}
              </Text>
            )}
          </TouchableOpacity>
        </View>

        <View style={{ alignItems: 'center', marginTop: 22 }}>
          <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 13, color: p.muted }}>
            {mode === 'login' ? "Don't have an account?" : 'Already have an account?'}
          </Text>
          <TouchableOpacity
            onPress={toggleMode}
            disabled={loading}
            accessibilityLabel={mode === 'login' ? 'Switch to sign up' : 'Switch to sign in'}
            accessibilityRole="button"
            style={{ minHeight: 40, justifyContent: 'center' }}
          >
            <Text style={{ fontFamily: clinicalTokens.fonts.heading, fontWeight: '600', fontSize: 15, color: p.accentText }}>
              {mode === 'login' ? 'Create an account' : 'Sign in instead'}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 22, gap: 22 }}>
          <TouchableOpacity
            onPress={() => void Linking.openURL(`${mobileApiBase()}/privacy`)}
            accessibilityRole="link"
            accessibilityLabel="Privacy policy"
            style={{ minHeight: 36, justifyContent: 'center' }}
          >
            <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 12, color: p.quiet }}>Privacy</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => void Linking.openURL(`${mobileApiBase()}/terms`)}
            accessibilityRole="link"
            accessibilityLabel="Terms of service"
            style={{ minHeight: 36, justifyContent: 'center' }}
          >
            <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 12, color: p.quiet }}>Terms</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
