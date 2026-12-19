package com.example.data

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FirestoreRepositoryTest {
    @Test
    fun observersRequireTheCurrentAuthenticatedUser() {
        assertTrue(FirestoreRepository.canObserveUserData("alice", "alice"))
        assertFalse(FirestoreRepository.canObserveUserData("alice", "bob"))
        assertFalse(FirestoreRepository.canObserveUserData(null, "alice"))
        assertFalse(FirestoreRepository.canObserveUserData("alice", ""))
        assertFalse(FirestoreRepository.canObserveUserData("", "alice"))
    }
}
