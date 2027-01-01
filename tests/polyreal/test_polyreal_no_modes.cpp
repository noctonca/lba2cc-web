/* PolyFistp on a host without rounding modes: it must truncate by itself, and give
   fistp's answer for what does not fit. */
#include <POLYGON/POLYREAL.H>

#include <limits>

#include "test_harness.h"

static void test_truncates_toward_zero(void) {
    PolyTruncateScope scope;
    ASSERT_EQ_INT(1, PolyFistp((POLY_REAL)1.75));
    ASSERT_EQ_INT(-1, PolyFistp((POLY_REAL)-1.75));
    ASSERT_EQ_INT(0, PolyFistp((POLY_REAL)-0.99));
    ASSERT_EQ_INT(2147483647, PolyFistp((POLY_REAL)2147483647.5));
}

static void test_out_of_range_is_the_indefinite_integer(void) {
    const S32 indefinite = (S32)0x80000000;
    ASSERT_EQ_INT(indefinite, PolyFistp((POLY_REAL)2147483648.0));
    ASSERT_EQ_INT(indefinite, PolyFistp((POLY_REAL)-2147483649.0));
    ASSERT_EQ_INT(indefinite, PolyFistp((POLY_REAL)std::numeric_limits<double>::quiet_NaN()));
    ASSERT_EQ_INT(-2147483647 - 1, PolyFistp((POLY_REAL)-2147483648.5));
}

int main(void) {
    RUN_TEST(test_truncates_toward_zero);
    RUN_TEST(test_out_of_range_is_the_indefinite_integer);
    TEST_SUMMARY();
    return test_failures != 0;
}
