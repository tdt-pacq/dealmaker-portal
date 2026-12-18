import firebase from 'firebase/compat/app';
import 'firebase/compat/auth';
import 'firebase/compat/firestore';

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAs9ix4W902ViLFCEDPfSTCJEfEIfQN9zY',
  authDomain: 'qsi-analyzer.firebaseapp.com',
  projectId: 'qsi-analyzer',
  storageBucket: 'qsi-analyzer.appspot.com',
  messagingSenderId: '103925083775',
  appId: '1:103925083775:web:acb99d3771dbf85e23594a',
};

export function getAnalyzerFirebase() {
  if (!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
  return firebase;
}

export function signOutAnalyzer() {
  if (!firebase.apps.length) return Promise.resolve();
  return firebase.auth().signOut().catch(() => {});
}
