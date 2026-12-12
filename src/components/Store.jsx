import React, { useState, useEffect } from 'react';
import { AuthProvider } from '../store/context/AuthContext';
import BookListScreen from '../store/screens/BookListScreen';
import BookDetailScreen from '../store/screens/BookDetailScreen';

export default function Store({ onSelectBookForAlignment, backHandlerRef }) {
  const [selectedRoute, setSelectedRoute] = useState({ name: 'BookList', params: {} });

  useEffect(() => {
    if (!backHandlerRef) return;
    backHandlerRef.current = () => {
      if (selectedRoute.name === 'BookDetail') {
        setSelectedRoute({ name: 'BookList', params: {} });
        return true;
      }
      return false;
    };
    return () => { if (backHandlerRef) backHandlerRef.current = null; };
  }, [selectedRoute.name, backHandlerRef]);

  const navigation = {
    navigate: (screenName, params) => {
      setSelectedRoute({ name: screenName, params: params || {} });
    },
    goBack: () => {
      setSelectedRoute({ name: 'BookList', params: {} });
    },
    push: (screenName, params) => {
      setSelectedRoute({ name: screenName, params: params || {} });
    },
    setOptions: () => {},
    addListener: () => () => {},
    removeListener: () => {},
    dispatch: () => {}
  };

  const route = {
    params: selectedRoute.params || {}
  };

  const isBookDetail = selectedRoute.name === 'BookDetail';

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (isBookDetail) {
      document.body.classList.add('in-book-detail-mode');
      window.scrollTo(0, 0);
    } else {
      document.body.classList.remove('in-book-detail-mode');
    }
    return () => {
      document.body.classList.remove('in-book-detail-mode');
    };
  }, [isBookDetail]);

  return (
    <AuthProvider>
      <div
        className="store-exact-wrapper"
        style={{
          width: '100%',
          ...(isBookDetail
            ? { flex: 1, height: '100%', minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }
            : { minHeight: '100vh' }),
          backgroundColor: '#F7F5F0',
          color: '#18181B'
        }}
      >
        {selectedRoute.name === 'BookDetail' ? (
          <BookDetailScreen 
            navigation={navigation} 
            route={route} 
            onSelectBookForAlignment={onSelectBookForAlignment}
          />
        ) : (
          <BookListScreen 
            navigation={navigation} 
            route={route} 
            onSelectBookForAlignment={onSelectBookForAlignment}
          />
        )}
      </div>
    </AuthProvider>
  );
}
