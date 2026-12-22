package com.example.data

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.IOException

class JobSearchClientTest {
    @Test
    fun boundedReadAcceptsSmallUtf8Responses() {
        val input = ByteArrayInputStream("{\"ok\":true}".toByteArray())
        assertEquals("{\"ok\":true}", JobSearchClient.readBounded(input, 100))
    }

    @Test(expected = IOException::class)
    fun boundedReadRejectsOversizedResponses() {
        val input = ByteArrayInputStream(ByteArray(101))
        JobSearchClient.readBounded(input, 100)
    }
}
