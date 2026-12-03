package com.example.data

import java.security.MessageDigest
import com.example.domain.JobNavigatorCatalog
import com.google.firebase.Firebase
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.auth
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.firestore.Query
import com.google.firebase.firestore.snapshots
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.tasks.await

class FirestoreRepository(
    private val db: FirebaseFirestore,
    private val auth: FirebaseAuth = Firebase.auth
) {
    private fun requireUserId(): String =
        auth.currentUser?.uid
            ?: throw IllegalStateException("User must be signed in with Google before accessing Firestore.")

    fun observeApplications(userId: String): Flow<List<JobApplication>> {
        if (userId.isBlank()) return emptyFlow()
        val path = "users/$userId/applications"
        return db.collection("users").document(userId).collection("applications")
            .orderBy("createdAt", Query.Direction.DESCENDING)
            .snapshots()
            .map { snapshot ->
                snapshot.toObjects(
                    JobApplication::class.java,
                    DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                )
            }
            .catch { error ->
                val firestoreError = generateSequence(error) { it.cause }
                    .filterIsInstance<FirebaseFirestoreException>()
                    .firstOrNull()
                if (firestoreError == null && error is CancellationException) throw error
                val exceptionToLog = firestoreError ?: (error as? Exception)
                if (exceptionToLog != null && auth.currentUser?.uid == userId) {
                    handleFirestoreError(exceptionToLog, OperationType.LIST, path)
                }
                throw error
            }
    }

    fun observeUserProfile(userId: String): Flow<UserProfileDoc?> {
        if (userId.isBlank()) return emptyFlow()
        val path = "users/$userId"
        return db.collection("users").document(userId)
            .snapshots()
            .map { snapshot ->
                if (snapshot.exists()) {
                    snapshot.toObject(
                        UserProfileDoc::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    )
                } else {
                    null
                }
            }
            .catch { error ->
                val firestoreError = generateSequence(error) { it.cause }
                    .filterIsInstance<FirebaseFirestoreException>()
                    .firstOrNull()
                if (firestoreError == null && error is CancellationException) throw error
                val exceptionToLog = firestoreError ?: (error as? Exception)
                if (exceptionToLog != null && auth.currentUser?.uid == userId) {
                    handleFirestoreError(exceptionToLog, OperationType.GET, path)
                }
                throw error
            }
    }

    suspend fun ensureUserProfile(
        defaultName: String,
        defaultEmail: String
    ): Result<Unit> {
        var docPath = "users/${auth.currentUser?.uid ?: "unauthenticated"}"
        return try {
            val uid = requireUserId()
            val docRef = db.collection("users").document(uid)
            docPath = docRef.path
            val snapshot = docRef.get().await()
            if (!snapshot.exists()) {
                val payload = mapOf(
                    "userId" to uid,
                    "name" to defaultName.ifBlank { JobNavigatorCatalog.profile.name }.take(100),
                    "phone" to JobNavigatorCatalog.profile.phone.take(60),
                    "email" to defaultEmail.ifBlank { JobNavigatorCatalog.profile.email }.take(200),
                    "linkedin" to JobNavigatorCatalog.profile.linkedin.take(300),
                    "city" to JobNavigatorCatalog.profile.city.take(100),
                    "customRoles" to emptyList<String>(),
                    "cvSummary" to "",
                    "dailyGoalTarget" to 5,
                    "recommendationLang" to "bilingual",
                    "createdAt" to FieldValue.serverTimestamp(),
                    "updatedAt" to FieldValue.serverTimestamp()
                )
                docRef.set(payload).await()
            }
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, docPath)
            Result.failure(e)
        }
    }

    suspend fun updateUserProfile(
        name: String,
        phone: String,
        email: String,
        linkedin: String,
        city: String,
        cvSummary: String,
        dailyGoalTarget: Int,
        recommendationLang: String
    ): Result<Unit> {
        var docPath = "users/${auth.currentUser?.uid ?: "unauthenticated"}"
        return try {
            val uid = requireUserId()
            val docRef = db.collection("users").document(uid)
            docPath = docRef.path
            val safeLang = if (recommendationLang in listOf("bilingual", "ar", "en")) recommendationLang else "bilingual"
            docRef.update(
                mapOf(
                    "name" to name.trim().take(100),
                    "phone" to phone.trim().take(60),
                    "email" to email.trim().take(200),
                    "linkedin" to linkedin.trim().take(300),
                    "city" to city.trim().take(100),
                    "cvSummary" to cvSummary.trim().take(3000),
                    "dailyGoalTarget" to dailyGoalTarget.coerceIn(1, 25),
                    "recommendationLang" to safeLang,
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            ).await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, docPath)
            Result.failure(e)
        }
    }

    suspend fun updateRecommendationLanguage(languageKey: String): Result<Unit> {
        var docPath = "users/${auth.currentUser?.uid ?: "unauthenticated"}"
        return try {
            val uid = requireUserId()
            val docRef = db.collection("users").document(uid)
            docPath = docRef.path
            val safeLang = if (languageKey in listOf("bilingual", "ar", "en")) languageKey else "bilingual"
            docRef.update(
                mapOf(
                    "recommendationLang" to safeLang,
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            ).await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, docPath)
            Result.failure(e)
        }
    }

    suspend fun updateCustomRoles(customRoles: List<String>): Result<Unit> {
        var docPath = "users/${auth.currentUser?.uid ?: "unauthenticated"}"
        return try {
            val uid = requireUserId()
            val docRef = db.collection("users").document(uid)
            docPath = docRef.path
            val sanitized = customRoles
                .map { it.trim().take(60) }
                .filter { it.isNotEmpty() }
                .distinct()
                .take(25)
            docRef.update(
                mapOf(
                    "customRoles" to sanitized,
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            ).await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, docPath)
            Result.failure(e)
        }
    }

    private fun stableApplicationDocumentId(url: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(url.toByteArray(Charsets.UTF_8))
        val hex = digest.joinToString("") { byte ->
            "%02x".format(byte.toInt() and 0xff)
        }
        return "url_$hex"
    }

    suspend fun addIfUrlNotTracked(
        role: String,
        source: String,
        url: String
    ): Result<Unit> {
        var colPath = "users/${auth.currentUser?.uid ?: "unauthenticated"}/applications"
        return try {
            val uid = requireUserId()
            val cleanUrl = url.trim().take(1000)
            val collectionRef = db.collection("users").document(uid).collection("applications")
            colPath = collectionRef.path

            if (cleanUrl.isNotEmpty()) {
                // Legacy records used random document IDs; check them before the stable-ID transaction.
                val legacyMatch = collectionRef.whereEqualTo("url", cleanUrl).limit(1).get().await()
                if (!legacyMatch.isEmpty) return Result.success(Unit)
            }

            val docRef = if (cleanUrl.isNotEmpty()) {
                collectionRef.document(stableApplicationDocumentId(cleanUrl))
            } else {
                collectionRef.document()
            }
            val payload = mapOf(
                "userId" to uid,
                "role" to role.trim().ifBlank { "Sales Specialist" }.take(120),
                "source" to source.trim().ifBlank { "Search" }.take(80),
                "company" to "",
                "url" to cleanUrl,
                "email" to "",
                "phone" to "",
                "status" to ApplicationStatus.OPENED.key,
                "notes" to "",
                "createdAt" to FieldValue.serverTimestamp(),
                "updatedAt" to FieldValue.serverTimestamp()
            )

            db.runTransaction { transaction ->
                val existing = transaction.get(docRef)
                if (existing.exists()) {
                    false
                } else {
                    transaction.set(docRef, payload)
                    true
                }
            }.await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.CREATE, colPath)
            Result.failure(e)
        }
    }

    suspend fun addManualApplication(
        company: String,
        role: String,
        email: String,
        phone: String,
        url: String
    ): Result<Unit> =
        addImportedApplication(
            company = company,
            role = role,
            email = email,
            phone = phone,
            url = url,
            source = "يدوي",
            notes = "",
            initialStatus = ApplicationStatus.APPLIED
        ).map { }

    suspend fun addImportedApplication(
        company: String,
        role: String,
        email: String,
        phone: String,
        url: String,
        source: String = "استيراد ذكي",
        notes: String = "",
        initialStatus: ApplicationStatus = ApplicationStatus.OPENED
    ): Result<String> {
        var colPath = "users/${auth.currentUser?.uid ?: "unauthenticated"}/applications"
        return try {
            val uid = requireUserId()
            val collectionRef = db.collection("users").document(uid).collection("applications")
            colPath = collectionRef.path
            val cleanUrl = url.trim().take(1000)

            if (cleanUrl.isNotEmpty()) {
                // Detect records created before deterministic URL IDs were introduced.
                val legacyMatch = collectionRef.whereEqualTo("url", cleanUrl).limit(1).get().await()
                if (!legacyMatch.isEmpty) {
                    return Result.failure(
                        IllegalStateException("This job listing is already in your application tracker.")
                    )
                }
            }

            val docRef = if (cleanUrl.isNotEmpty()) {
                collectionRef.document(stableApplicationDocumentId(cleanUrl))
            } else {
                collectionRef.document()
            }
            colPath = docRef.path

            val payload = mapOf(
                "userId" to uid,
                "role" to role.trim().ifBlank { "Sales Specialist" }.take(120),
                "source" to source.trim().ifBlank { "استيراد ذكي" }.take(80),
                "company" to company.trim().take(120),
                "url" to cleanUrl,
                "email" to email.trim().take(200),
                "phone" to phone.trim().take(60),
                "status" to initialStatus.key,
                "notes" to notes.trim().take(1000),
                "createdAt" to FieldValue.serverTimestamp(),
                "updatedAt" to FieldValue.serverTimestamp()
            )

            val inserted = db.runTransaction { transaction ->
                val existing = transaction.get(docRef)
                if (existing.exists()) {
                    false
                } else {
                    transaction.set(docRef, payload)
                    true
                }
            }.await()

            if (!inserted) {
                Result.failure(
                    IllegalStateException("This job listing is already in your application tracker.")
                )
            } else {
                Result.success(docRef.id)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.CREATE, colPath)
            Result.failure(e)
        }
    }

    suspend fun updateApplicationStatus(
        applicationId: String,
        newStatus: ApplicationStatus
    ): Result<Unit> {
        var docPath = "users/${auth.currentUser?.uid ?: "unauthenticated"}/applications/$applicationId"
        return try {
            val uid = requireUserId()
            require(applicationId.isNotBlank()) { "Application ID must not be blank" }
            val docRef = db.collection("users").document(uid)
                .collection("applications").document(applicationId)
            docPath = docRef.path
            docRef.update(
                mapOf(
                    "status" to newStatus.key,
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            ).await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, docPath)
            Result.failure(e)
        }
    }

    suspend fun updateApplicationContact(
        applicationId: String,
        email: String,
        phone: String
    ): Result<Unit> {
        var docPath = "users/${auth.currentUser?.uid ?: "unauthenticated"}/applications/$applicationId"
        return try {
            val uid = requireUserId()
            require(applicationId.isNotBlank()) { "Application ID must not be blank" }
            val docRef = db.collection("users").document(uid)
                .collection("applications").document(applicationId)
            docPath = docRef.path
            docRef.update(
                mapOf(
                    "email" to email.trim().take(200),
                    "phone" to phone.trim().take(60),
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            ).await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, docPath)
            Result.failure(e)
        }
    }

    suspend fun updateApplicationNotes(
        applicationId: String,
        notes: String
    ): Result<Unit> {
        var docPath = "users/${auth.currentUser?.uid ?: "unauthenticated"}/applications/$applicationId"
        return try {
            val uid = requireUserId()
            require(applicationId.isNotBlank()) { "Application ID must not be blank" }
            val docRef = db.collection("users").document(uid)
                .collection("applications").document(applicationId)
            docPath = docRef.path
            docRef.update(
                mapOf(
                    "notes" to notes.trim().take(1000),
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            ).await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, docPath)
            Result.failure(e)
        }
    }

    suspend fun deleteApplication(applicationId: String): Result<Unit> {
        var docPath = "users/${auth.currentUser?.uid ?: "unauthenticated"}/applications/$applicationId"
        return try {
            val uid = requireUserId()
            require(applicationId.isNotBlank()) { "Application ID must not be blank" }
            val docRef = db.collection("users").document(uid)
                .collection("applications").document(applicationId)
            docPath = docRef.path
            docRef.delete().await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.DELETE, docPath)
            Result.failure(e)
        }
    }
}
